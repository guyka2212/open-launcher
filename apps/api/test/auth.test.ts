import { beforeEach, describe, expect, it } from "vitest";
import { eq } from "@open-launcher/db/orm";
import { users } from "@open-launcher/db";
import { TOKEN_TTL } from "@open-launcher/shared";
import { pkceS256, randomToken } from "../src/lib/crypto";
import { TEST_ENV, bearer, login, setup, type TestCtx } from "./helpers";

let t: TestCtx;
beforeEach(async () => {
  t = await setup();
});

async function startFlow(query: string) {
  const res = await t.request(`/v1/auth/github/start?${query}`);
  return { res, state: res.status === 302 ? new URL(res.headers.get("location")!).searchParams.get("state")! : null };
}

describe("GitHub login (desktop loopback + PKCE)", () => {
  it("logs in, creates the user and returns working tokens", async () => {
    const pair = await login(t);
    expect(pair.access_token).toBeTruthy();
    expect(pair.refresh_token).toMatch(/^rt_/);
    expect(pair.access_expires_at).toBe(t.clock.now + TOKEN_TTL.access * 1000);

    const me = await t.request("/v1/me", { headers: bearer(pair.access_token) });
    expect(me.status).toBe(200);
    expect(await me.json()).toMatchObject({ username: "octo-cat", displayName: "Octo Cat", role: "user" });
  });

  it("reuses the same account on a second login", async () => {
    await login(t);
    t.github.profile = { ...t.github.profile, login: "octo-renamed", avatarUrl: "https://avatars.example/new" };
    await login(t);
    const all = await t.db.select().from(users);
    expect(all).toHaveLength(1);
    expect(all[0]!.avatarUrl).toBe("https://avatars.example/new");
  });

  it("redirects to GitHub with our callback URL", async () => {
    const challenge = await pkceS256(randomToken(48));
    const { res } = await startFlow(`code_challenge=${challenge}&redirect_port=50000`);
    expect(res.status).toBe(302);
    const loc = new URL(res.headers.get("location")!);
    expect(loc.searchParams.get("redirect_uri")).toBe("http://127.0.0.1:8787/v1/auth/github/callback");
  });

  it("sends Android logins back to the app deep link", async () => {
    const challenge = await pkceS256(randomToken(48));
    const { state } = await startFlow(`code_challenge=${challenge}&redirect_app=android`);
    const cb = await t.request(`/v1/auth/github/callback?state=${state}&code=gh-code`);
    expect(cb.headers.get("location")).toMatch(/^openlauncher:\/\/auth\?code=/);
  });

  it("rejects start without exactly one redirect target", async () => {
    const challenge = await pkceS256(randomToken(48));
    expect((await startFlow(`code_challenge=${challenge}`)).res.status).toBe(400);
    expect((await startFlow(`code_challenge=${challenge}&redirect_port=50000&redirect_app=android`)).res.status).toBe(400);
    expect((await startFlow(`code_challenge=short&redirect_port=50000`)).res.status).toBe(400);
    expect((await startFlow(`code_challenge=${challenge}&redirect_port=80`)).res.status).toBe(400);
  });

  it("rejects an unknown, reused or expired state", async () => {
    expect((await t.request("/v1/auth/github/callback?state=nope&code=gh-code")).status).toBe(400);

    const challenge = await pkceS256(randomToken(48));
    const { state } = await startFlow(`code_challenge=${challenge}&redirect_port=50000`);
    expect((await t.request(`/v1/auth/github/callback?state=${state}&code=gh-code`)).status).toBe(302);
    expect((await t.request(`/v1/auth/github/callback?state=${state}&code=gh-code`)).status).toBe(400);

    const { state: s2 } = await startFlow(`code_challenge=${challenge}&redirect_port=50000`);
    t.clock.now += 11 * 60_000;
    expect((await t.request(`/v1/auth/github/callback?state=${s2}&code=gh-code`)).status).toBe(400);
  });

  it("passes GitHub errors back to the app without a code", async () => {
    const challenge = await pkceS256(randomToken(48));
    const { state } = await startFlow(`code_challenge=${challenge}&redirect_port=50000`);
    t.github.failExchange = true;
    const cb = await t.request(`/v1/auth/github/callback?state=${state}&code=gh-code`);
    const back = new URL(cb.headers.get("location")!);
    expect(back.origin).toBe("http://127.0.0.1:50000");
    expect(back.searchParams.get("error")).toBe("github_error");
    expect(back.searchParams.get("code")).toBeNull();
  });
});

describe("unconfigured GitHub app", () => {
  it("shows a clear setup message instead of sending users to GitHub", async () => {
    const challenge = await pkceS256(randomToken(48));
    const res = await t.app.request(
      `/v1/auth/github/start?code_challenge=${challenge}&redirect_port=50000`,
      { headers: { "cf-connecting-ip": "192.0.2.9" } },
      { ...TEST_ENV, GITHUB_CLIENT_ID: "replace-me" },
    );
    // First request on this fresh app, so the placeholder env is the one it uses.
    expect(res.status).toBe(503);
    expect(await res.text()).toContain("GitHub sign-in is not set up");
    const { githubConfigured } = await import("../src/routes/auth");
    expect(githubConfigured("replace-me", "x")).toBe(false);
    expect(githubConfigured("Ov23liAbc", " REPLACE-ME ")).toBe(false);
    expect(githubConfigured("Ov23liAbc", "0123456789abcdef")).toBe(true);
  });
});

describe("code exchange", () => {
  async function getCode() {
    const verifier = randomToken(48);
    const { state } = await startFlow(`code_challenge=${await pkceS256(verifier)}&redirect_port=50000`);
    const cb = await t.request(`/v1/auth/github/callback?state=${state}&code=gh-code`);
    return { verifier, code: new URL(cb.headers.get("location")!).searchParams.get("code")! };
  }
  const exchange = (code: string, code_verifier: string) =>
    t.request("/v1/auth/token", { method: "POST", body: JSON.stringify({ code, code_verifier }) });

  it("rejects a wrong PKCE verifier", async () => {
    const { code } = await getCode();
    expect((await exchange(code, randomToken(48))).status).toBe(400);
  });

  it("allows each code only once", async () => {
    const { code, verifier } = await getCode();
    expect((await exchange(code, verifier)).status).toBe(200);
    expect((await exchange(code, verifier)).status).toBe(400);
  });

  it("expires codes after 2 minutes", async () => {
    const { code, verifier } = await getCode();
    t.clock.now += 3 * 60_000;
    expect((await exchange(code, verifier)).status).toBe(400);
  });
});

describe("tokens", () => {
  const refresh = (refresh_token: string) =>
    t.request("/v1/auth/refresh", { method: "POST", body: JSON.stringify({ refresh_token }) });

  it("rejects missing, malformed and expired access tokens", async () => {
    expect((await t.request("/v1/me")).status).toBe(401);
    expect((await t.request("/v1/me", { headers: bearer("garbage") })).status).toBe(401);
    const pair = await login(t);
    // tampered signature
    expect((await t.request("/v1/me", { headers: bearer(pair.access_token.slice(0, -2) + "xx") })).status).toBe(401);
    // tampered payload (role escalation attempt)
    const [h, , s] = pair.access_token.split(".");
    const forged = Buffer.from(JSON.stringify({ sub: "x", role: "admin", typ: "access", exp: 9e9 })).toString("base64url");
    expect((await t.request("/v1/me", { headers: bearer(`${h}.${forged}.${s}`) })).status).toBe(401);
    // alg=none
    const none = Buffer.from(JSON.stringify({ alg: "none", typ: "JWT" })).toString("base64url");
    expect((await t.request("/v1/me", { headers: bearer(`${none}.${forged}.`) })).status).toBe(401);
    // still valid just before expiry, rejected after
    t.clock.now += TOKEN_TTL.access * 1000 - 1000;
    expect((await t.request("/v1/me", { headers: bearer(pair.access_token) })).status).toBe(200);
    t.clock.now += 2000;
    expect((await t.request("/v1/me", { headers: bearer(pair.access_token) })).status).toBe(401);
  });

  it("rotates refresh tokens", async () => {
    const pair = await login(t);
    const r1 = await refresh(pair.refresh_token);
    expect(r1.status).toBe(200);
    const next = (await r1.json()) as { refresh_token: string; access_token: string };
    expect(next.refresh_token).not.toBe(pair.refresh_token);
    expect((await t.request("/v1/me", { headers: bearer(next.access_token) })).status).toBe(200);
  });

  it("revokes the whole family when an old refresh token is reused", async () => {
    const pair = await login(t);
    const next = (await (await refresh(pair.refresh_token)).json()) as { refresh_token: string };
    expect((await refresh(pair.refresh_token)).status).toBe(401); // stolen copy
    expect((await refresh(next.refresh_token)).status).toBe(401); // legit one is now dead too
  });

  it("rejects expired refresh tokens", async () => {
    const pair = await login(t);
    t.clock.now += TOKEN_TTL.refresh * 1000 + 1;
    expect((await refresh(pair.refresh_token)).status).toBe(401);
  });

  it("logout revokes the refresh token", async () => {
    const pair = await login(t);
    const out = await t.request("/v1/auth/logout", {
      method: "POST",
      headers: bearer(pair.access_token),
      body: JSON.stringify({ refresh_token: pair.refresh_token }),
    });
    expect(out.status).toBe(200);
    expect((await refresh(pair.refresh_token)).status).toBe(401);
  });

  it("blocks banned users on every endpoint", async () => {
    const pair = await login(t);
    await t.db.update(users).set({ isBanned: true }).where(eq(users.username, "octo-cat"));
    expect((await t.request("/v1/me", { headers: bearer(pair.access_token) })).status).toBe(403);
    expect((await refresh(pair.refresh_token)).status).toBe(403);

    // and a new login is refused at the callback
    const challenge = await pkceS256(randomToken(48));
    const { state } = await startFlow(`code_challenge=${challenge}&redirect_port=50000`);
    const cb = await t.request(`/v1/auth/github/callback?state=${state}&code=gh-code`);
    expect(new URL(cb.headers.get("location")!).searchParams.get("error")).toBe("banned");
  });
});

describe("rate limiting", () => {
  it("limits login starts per IP and resets next window", async () => {
    const challenge = await pkceS256(randomToken(48));
    const hit = (ip: string) => t.request(`/v1/auth/github/start?code_challenge=${challenge}&redirect_port=50000`, { ip });
    for (let i = 0; i < 10; i++) expect((await hit("198.51.100.7")).status).toBe(302);
    const blocked = await hit("198.51.100.7");
    expect(blocked.status).toBe(429);
    expect(Number(blocked.headers.get("retry-after"))).toBeGreaterThan(0);
    expect((await hit("198.51.100.8")).status).toBe(302); // other IPs unaffected
    t.clock.now += 61_000;
    expect((await hit("198.51.100.7")).status).toBe(302);
  });
});

describe("misc", () => {
  it("health check reaches the database", async () => {
    const res = await t.request("/v1/health");
    expect(res.status).toBe(200);
  });

  it("CORS only allows configured origins", async () => {
    const ok = await t.request("/v1/health", { headers: { Origin: "tauri://localhost" } });
    expect(ok.headers.get("access-control-allow-origin")).toBe("tauri://localhost");
    const bad = await t.request("/v1/health", { headers: { Origin: "https://evil.example" } });
    expect(bad.headers.get("access-control-allow-origin")).toBeNull();
  });

  it("returns JSON 404 for unknown routes", async () => {
    const res = await t.request("/v1/nope");
    expect(res.status).toBe(404);
    expect(await res.json()).toMatchObject({ error: { code: "not_found" } });
  });
});
