import { Hono } from "hono";
import { z } from "zod";
import { and, eq } from "@open-launcher/db/orm";
import { newsPosts } from "@open-launcher/db";
import {
  UPLOAD_MAX_BYTES,
  gameCreateSchema,
  gameUpdateSchema,
  githubInspectBody,
  mediaOrderBody,
  newId,
  newsBody,
  versionCreateBody,
  versionPatchBody,
} from "@open-launcher/shared";
import type { AppEnv, Env } from "../env";
import { badRequest, notFound } from "../lib/errors";
import { validate } from "../lib/validate";
import { requireAuth } from "../middleware/auth";
import { RATE_LIMITS, rateLimit } from "../middleware/rate-limit";
import {
  addMedia,
  addVersion,
  createGame,
  creatorGame,
  creatorStats,
  deleteGame,
  deleteMedia,
  deleteVersion,
  editableGame,
  inspectRelease,
  listCreatorGames,
  patchVersion,
  reorderScreenshots,
  setStatus,
  updateGame,
} from "../services/creator";
import { notifyGameUpdated, notifyNews } from "../services/notify";

const idParam = z.object({ id: z.string().min(1).max(64) });
const verParam = idParam.extend({ vid: z.string().min(1).max(64) });
const mediaParam = idParam.extend({ mediaId: z.string().min(1).max(64) });
const newsParam = idParam.extend({ postId: z.string().min(1).max(64) });
const MEDIA_KINDS = ["cover", "header", "screenshot"] as const;

const githubAuth = (env: Env) => ({
  token: env.GITHUB_API_TOKEN || undefined,
  clientId: env.GITHUB_CLIENT_ID,
  clientSecret: env.GITHUB_CLIENT_SECRET,
});

export const creatorRoutes = new Hono<AppEnv>()
  .use("*", requireAuth)

  .post("/github/inspect", rateLimit(RATE_LIMITS.githubInspect), validate("json", githubInspectBody), async (c) =>
    c.json(await inspectRelease(c.get("deps").releases, c.req.valid("json").url, githubAuth(c.get("env")))),
  )

  .get("/games", async (c) => c.json(await listCreatorGames(c.get("db"), c.get("user").id)))

  .post("/games", validate("json", gameCreateSchema), async (c) =>
    c.json(await createGame(c.get("db"), c.get("user"), c.req.valid("json"), c.get("deps").now()), 201),
  )

  .get("/games/:id", validate("param", idParam), async (c) => {
    const g = await editableGame(c.get("db"), c.get("user"), c.req.valid("param").id);
    return c.json(await creatorGame(c.get("db"), g.id));
  })

  .patch("/games/:id", validate("param", idParam), validate("json", gameUpdateSchema), async (c) =>
    c.json(await updateGame(c.get("db"), c.get("user"), c.req.valid("param").id, c.req.valid("json"), c.get("deps").now())),
  )

  .delete("/games/:id", validate("param", idParam), async (c) => {
    await deleteGame(c.get("db"), c.get("user"), c.req.valid("param").id);
    return c.json({ ok: true });
  })

  .post(
    "/games/:id/:action{publish|unlist|unpublish}",
    validate("param", idParam.extend({ action: z.enum(["publish", "unlist", "unpublish"]) })),
    async (c) => {
      const { id, action } = c.req.valid("param");
      return c.json(await setStatus(c.get("db"), c.get("user"), id, action, c.get("deps").now()));
    },
  )

  // ----- media -----
  .post("/games/:id/media", rateLimit(RATE_LIMITS.upload), validate("param", idParam), async (c) => {
    const len = Number(c.req.header("content-length") ?? 0);
    if (len > UPLOAD_MAX_BYTES + 64 * 1024) throw badRequest("Images must be 3 MB or smaller");
    const form = await c.req.formData().catch(() => null);
    if (!form) throw badRequest("Send the image as multipart/form-data");
    const type = String(form.get("type") ?? "");
    const file = form.get("file");
    if (!(MEDIA_KINDS as readonly string[]).includes(type)) throw badRequest("type must be cover, header or screenshot");
    if (!file || typeof file === "string") throw badRequest("Attach the image as `file`");
    if (file.size > UPLOAD_MAX_BYTES) throw badRequest("Images must be 3 MB or smaller");
    const dim = (k: string) => {
      const n = Number(form.get(k));
      return Number.isInteger(n) && n > 0 && n < 20_000 ? n : null;
    };
    const game = await addMedia(
      c.get("db"),
      c.get("user"),
      c.req.valid("param").id,
      {
        type: type as (typeof MEDIA_KINDS)[number],
        bytes: new Uint8Array(await file.arrayBuffer()),
        width: dim("width"),
        height: dim("height"),
        publicApiUrl: c.get("env").PUBLIC_API_URL,
      },
      c.get("deps").now(),
    );
    return c.json(game, 201);
  })

  .patch("/games/:id/media/order", validate("param", idParam), validate("json", mediaOrderBody), async (c) =>
    c.json(await reorderScreenshots(c.get("db"), c.get("user"), c.req.valid("param").id, c.req.valid("json").ids)),
  )

  .delete("/games/:id/media/:mediaId", validate("param", mediaParam), async (c) => {
    const p = c.req.valid("param");
    return c.json(await deleteMedia(c.get("db"), c.get("user"), p.id, p.mediaId));
  })

  // ----- versions -----
  .post(
    "/games/:id/versions",
    rateLimit(RATE_LIMITS.githubInspect),
    validate("param", idParam),
    validate("json", versionCreateBody),
    async (c) => {
      const db = c.get("db");
      const nowMs = c.get("deps").now();
      const res = await addVersion(
        db,
        c.get("deps").releases,
        c.get("user"),
        c.req.valid("param").id,
        c.req.valid("json"),
        nowMs,
        githubAuth(c.get("env")),
      );
      if (res.isUpdate && res.game.status !== "draft") {
        await notifyGameUpdated(db, res.game.id, res.versionId, c.get("user").id, nowMs);
      }
      return c.json(res.game, 201);
    },
  )

  .patch("/games/:id/versions/:vid", validate("param", verParam), validate("json", versionPatchBody), async (c) => {
    const p = c.req.valid("param");
    return c.json(await patchVersion(c.get("db"), c.get("user"), p.id, p.vid, c.req.valid("json")));
  })

  .delete("/games/:id/versions/:vid", validate("param", verParam), async (c) => {
    const p = c.req.valid("param");
    return c.json(await deleteVersion(c.get("db"), c.get("user"), p.id, p.vid));
  })

  // ----- news -----
  .post("/games/:id/news", validate("param", idParam), validate("json", newsBody), async (c) => {
    const db = c.get("db");
    const g = await editableGame(db, c.get("user"), c.req.valid("param").id);
    const nowMs = c.get("deps").now();
    const id = newId(nowMs);
    await db.insert(newsPosts).values({ id, gameId: g.id, authorId: c.get("user").id, ...c.req.valid("json"), createdAt: new Date(nowMs) });
    if (g.status !== "draft") await notifyNews(db, g.id, id, c.get("user").id, nowMs);
    return c.json({ id }, 201);
  })

  .patch("/games/:id/news/:postId", validate("param", newsParam), validate("json", newsBody.partial()), async (c) => {
    const db = c.get("db");
    const p = c.req.valid("param");
    const g = await editableGame(db, c.get("user"), p.id);
    const r = await db
      .update(newsPosts)
      .set({ ...c.req.valid("json"), updatedAt: new Date(c.get("deps").now()) })
      .where(and(eq(newsPosts.id, p.postId), eq(newsPosts.gameId, g.id)))
      .returning({ id: newsPosts.id });
    if (!r.length) throw notFound("Post not found");
    return c.json({ ok: true });
  })

  .delete("/games/:id/news/:postId", validate("param", newsParam), async (c) => {
    const db = c.get("db");
    const p = c.req.valid("param");
    const g = await editableGame(db, c.get("user"), p.id);
    const r = await db
      .delete(newsPosts)
      .where(and(eq(newsPosts.id, p.postId), eq(newsPosts.gameId, g.id)))
      .returning({ id: newsPosts.id });
    if (!r.length) throw notFound("Post not found");
    return c.json({ ok: true });
  })

  // ----- stats -----
  .get(
    "/games/:id/stats",
    validate("param", idParam),
    validate("query", z.object({ days: z.coerce.number().int().min(7).max(365).default(30) })),
    async (c) => {
      const g = await editableGame(c.get("db"), c.get("user"), c.req.valid("param").id);
      return c.json(await creatorStats(c.get("db"), g.id, c.req.valid("query").days, c.get("deps").now()));
    },
  );
