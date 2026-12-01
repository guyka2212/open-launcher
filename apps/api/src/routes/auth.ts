import { Hono } from "hono";
import { and, eq, gt, isNull } from "@open-launcher/db/orm";
import { authCodes, oauthStates, users } from "@open-launcher/db";
import { authStartQuery, refreshBody, tokenExchangeBody } from "@open-launcher/shared";
import { z } from "zod";
import type { AppEnv } from "../env";
import { pkceS256, randomToken, safeEqual, sha256Hex } from "../lib/crypto";
import { ApiError, badRequest, forbidden } from "../lib/errors";
import { validate } from "../lib/validate";
import { requireAuth } from "../middleware/auth";
import { RATE_LIMITS, rateLimit } from "../middleware/rate-limit";
import { issueTokenPair, revokeAllForUser, revokeByToken, rotateRefreshToken } from "../services/tokens";
import { upsertGithubUser } from "../services/users";

const STATE_TTL_MS = 10 * 60_000;
const CODE_TTL_MS = 2 * 60_000;

export const ANDROID_REDIRECT = "openlauncher://auth";

const PLACEHOLDERS = new Set(["", "replace-me", "changeme", "your-client-id"]);
export const githubConfigured = (id: string, secret: string) =>
  !PLACEHOLDERS.has(id.trim().toLowerCase()) && !PLACEHOLDERS.has(secret.trim().toLowerCase());

const callbackUrl =(publicUrl: string) => `${publicUrl.replace(/\/$/, "")}/v1/auth/github/callback`;

function appRedirect(port: number | null, app: string | null, params: Record<string, string>): string {
  const base = port ? `http://127.0.0.1:${port}/callback` : ANDROID_REDIRECT;
  if (!port && app !== "android") throw badRequest("Unknown redirect target");
  const u = new URL(base);
  for (const [k, v] of Object.entries(params)) u.searchParams.set(k, v);
  return u.toString();
}

/** Minimal page for errors that happen before we know where to send the user. */
function errorPage(message: string): string {
  const safe = message.replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`);
  return `<!doctype html><meta charset="utf-8"><title>Open Launcher</title>
<body style="background:#0B0D12;color:#fff;font-family:Inter,system-ui,sans-serif;display:grid;place-items:center;height:100vh;margin:0">
<div style="text-align:center"><h1 style="font-family:'Space Grotesk',sans-serif">Sign-in failed</h1>
<p style="color:#A9B1C2">${safe}</p><p style="color:#A9B1C2">Close this tab and try again from the launcher.</p></div></body>`;
}

export const authRoutes = new Hono<AppEnv>()
  .get("/github/start", rateLimit(RATE_LIMITS.login), validate("query", authStartQuery), async (c) => {
    const q = c.req.valid("query");
    const env = c.get("env");
    if (!githubConfigured(env.GITHUB_CLIENT_ID, env.GITHUB_CLIENT_SECRET)) {
      // GitHub answers an unknown client_id with a bare 404 page; say what is actually wrong.
      return c.html(
        errorPage(
          "GitHub sign-in is not set up on this server yet. Add GITHUB_CLIENT_ID and GITHUB_CLIENT_SECRET from your GitHub OAuth App to apps/api/.dev.vars, then restart the API.",
        ),
        503,
      );
    }
    const state = randomToken(24);
    await c.get("db").insert(oauthStates).values({
      state,
      codeChallenge: q.code_challenge,
      redirectPort: q.redirect_port ?? null,
      redirectApp: q.redirect_app ?? null,
      expiresAt: new Date(c.get("deps").now() + STATE_TTL_MS),
    });
    const url = c.get("deps").github.authorizeUrl({
      clientId: env.GITHUB_CLIENT_ID,
      redirectUri: callbackUrl(env.PUBLIC_API_URL),
      state,
    });
    return c.redirect(url, 302);
  })

  .get(
    "/github/callback",
    validate(
      "query",
      z.object({
        state: z.string().min(1).max(100),
        code: z.string().min(1).max(200).optional(),
        error: z.string().max(200).optional(),
      }),
    ),
    async (c) => {
      const q = c.req.valid("query");
      const db = c.get("db");
      const { env, deps } = { env: c.get("env"), deps: c.get("deps") };
      const nowMs = deps.now();

      // One-time state: delete it as we read it.
      const [st] = await db.delete(oauthStates).where(eq(oauthStates.state, q.state)).returning();
      if (!st || st.expiresAt.getTime() <= nowMs) {
        return c.html(errorPage("This sign-in link expired."), 400);
      }
      const back = (params: Record<string, string>) => c.redirect(appRedirect(st.redirectPort, st.redirectApp, params), 302);

      if (q.error || !q.code) return back({ error: q.error === "access_denied" ? "access_denied" : "github_error" });

      try {
        const ghToken = await deps.github.exchangeCode({
          clientId: env.GITHUB_CLIENT_ID,
          clientSecret: env.GITHUB_CLIENT_SECRET,
          code: q.code,
          redirectUri: callbackUrl(env.PUBLIC_API_URL),
        });
        const profile = await deps.github.getProfile(ghToken);
        const user = await upsertGithubUser(db, profile, nowMs, env.ADMIN_GITHUB_LOGINS);
        if (user.isBanned) return back({ error: "banned" });

        const code = randomToken(32);
        await db.insert(authCodes).values({
          codeHash: await sha256Hex(code),
          userId: user.id,
          codeChallenge: st.codeChallenge,
          expiresAt: new Date(nowMs + CODE_TTL_MS),
        });
        return back({ code });
      } catch (e) {
        console.error("github callback failed", e);
        return back({ error: "github_error" });
      }
    },
  )

  .post("/token", rateLimit(RATE_LIMITS.token), validate("json", tokenExchangeBody), async (c) => {
    const { code, code_verifier } = c.req.valid("json");
    const db = c.get("db");
    const nowMs = c.get("deps").now();
    const invalid = () => new ApiError(400, "invalid_code", "This sign-in code is invalid or expired");

    // Mark used atomically; a second exchange of the same code finds nothing.
    const [row] = await db
      .update(authCodes)
      .set({ usedAt: new Date(nowMs) })
      .where(
        and(
          eq(authCodes.codeHash, await sha256Hex(code)),
          isNull(authCodes.usedAt),
          gt(authCodes.expiresAt, new Date(nowMs)),
        ),
      )
      .returning();
    if (!row) throw invalid();
    if (!safeEqual(await pkceS256(code_verifier), row.codeChallenge)) throw invalid();

    const [u] = await db
      .select({ role: users.role, isBanned: users.isBanned })
      .from(users)
      .where(eq(users.id, row.userId))
      .limit(1);
    if (!u) throw invalid();
    if (u.isBanned) throw forbidden("This account is banned");

    const { refreshId: _r, ...pair } = await issueTokenPair(db, {
      userId: row.userId,
      role: u.role,
      secret: c.get("env").JWT_SECRET,
      nowMs,
      userAgent: c.req.header("user-agent"),
    });
    return c.json(pair);
  })

  .post("/refresh", rateLimit(RATE_LIMITS.token), validate("json", refreshBody), async (c) => {
    const pair = await rotateRefreshToken(c.get("db"), {
      refreshToken: c.req.valid("json").refresh_token,
      secret: c.get("env").JWT_SECRET,
      nowMs: c.get("deps").now(),
      userAgent: c.req.header("user-agent"),
    });
    return c.json(pair);
  })

  .post(
    "/logout",
    requireAuth,
    validate("json", z.object({ refresh_token: z.string().max(200).optional(), all_devices: z.boolean().optional() })),
    async (c) => {
      const body = c.req.valid("json");
      const { id } = c.get("user");
      const nowMs = c.get("deps").now();
      if (body.all_devices) await revokeAllForUser(c.get("db"), id, nowMs);
      else if (body.refresh_token) await revokeByToken(c.get("db"), id, body.refresh_token, nowMs);
      return c.json({ ok: true });
    },
  );
