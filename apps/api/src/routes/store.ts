import { Hono } from "hono";
import { z } from "zod";
import { and, eq, sql } from "@open-launcher/db/orm";
import { followsDevelopers, games, users } from "@open-launcher/db";
import { PLATFORMS, gameSearchQuery, reviewListQuery, type DeveloperPage } from "@open-launcher/shared";
import type { AppEnv } from "../env";
import { notFound } from "../lib/errors";
import { clientIp } from "../lib/request";
import { validate } from "../lib/validate";
import { optionalAuth, requireAuth } from "../middleware/auth";
import { claimJob, recomputePopularity } from "../services/stats";
import { listable, relatedGames, searchGames, storeHome, suggestGames, tagsWithCounts, toCards } from "../services/catalog";
import {
  findReachableGame,
  gameDetail,
  listNews,
  listReviews,
  listVersions,
  recordView,
  requestDownload,
} from "../services/game-detail";

const idParam = z.object({ id: z.string().min(1).max(120) });
const pageQuery = z.object({
  cursor: z.string().regex(/^\d{1,6}$/).optional(),
  limit: z.coerce.number().int().min(1).max(50).default(10),
});

/** Public store data is cacheable for a short time (not per-user responses). */
const publicCache = (seconds: number) => ({ "Cache-Control": `public, max-age=${seconds}` });

export const storeRoutes = new Hono<AppEnv>()
  .get("/store/home", async (c) => {
    const db = c.get("db");
    const nowMs = c.get("deps").now();
    // Refresh the "popular this week" scores at most once an hour, on the first request.
    if (await claimJob(db, "popularity", 3_600_000, nowMs)) await recomputePopularity(db, nowMs);
    return c.json(await storeHome(db, nowMs), 200, publicCache(30));
  })

  .get("/tags", async (c) => c.json(await tagsWithCounts(c.get("db")), 200, publicCache(300)))

  .get("/games", validate("query", gameSearchQuery), async (c) =>
    c.json(await searchGames(c.get("db"), c.req.valid("query"), c.get("deps").now())),
  )

  .get("/games/suggest", validate("query", z.object({ q: z.string().trim().min(1).max(100) })), async (c) =>
    c.json(await suggestGames(c.get("db"), c.req.valid("query").q, c.get("deps").now())),
  )

  .get("/games/:id", optionalAuth, validate("param", idParam), async (c) => {
    const user = c.get("user");
    return c.json(await gameDetail(c.get("db"), c.req.valid("param").id, c.get("deps").now(), user?.id ?? null));
  })

  .get("/games/:id/related", validate("param", idParam), async (c) => {
    const g = await findReachableGame(c.get("db"), c.req.valid("param").id);
    if (!g) throw notFound("Game not found");
    return c.json(await relatedGames(c.get("db"), g.id, c.get("deps").now()));
  })

  .get("/games/:id/reviews", validate("param", idParam), validate("query", reviewListQuery), async (c) => {
    const g = await findReachableGame(c.get("db"), c.req.valid("param").id);
    if (!g) throw notFound("Game not found");
    return c.json(await listReviews(c.get("db"), g.id, c.req.valid("query")));
  })

  .get("/games/:id/news", validate("param", idParam), validate("query", pageQuery), async (c) => {
    const g = await findReachableGame(c.get("db"), c.req.valid("param").id);
    if (!g) throw notFound("Game not found");
    const q = c.req.valid("query");
    return c.json(await listNews(c.get("db"), g.id, q.cursor, q.limit));
  })

  .get("/games/:id/versions", validate("param", idParam), async (c) => {
    const g = await findReachableGame(c.get("db"), c.req.valid("param").id);
    if (!g) throw notFound("Game not found");
    return c.json(await listVersions(c.get("db"), g.id, c.get("deps").now()));
  })

  .get(
    "/games/:id/download",
    requireAuth,
    validate("param", idParam),
    validate("query", z.object({ os: z.enum(PLATFORMS) })),
    async (c) =>
      c.json(
        await requestDownload(c.get("db"), {
          idOrSlug: c.req.valid("param").id,
          os: c.req.valid("query").os,
          userId: c.get("user").id,
          nowMs: c.get("deps").now(),
        }),
      ),
  )

  .post("/games/:id/view", optionalAuth, validate("param", idParam), async (c) => {
    const g = await findReachableGame(c.get("db"), c.req.valid("param").id);
    if (!g) throw notFound("Game not found");
    const viewer = c.get("user")?.id ?? `ip:${clientIp(c)}`;
    const counted = await recordView(c.get("db"), g.id, viewer, c.get("deps").now());
    return c.json({ counted });
  })

  .get("/developers/:username", optionalAuth, validate("param", z.object({ username: z.string().min(1).max(60) })), async (c) => {
    const db = c.get("db");
    const [u] = await db
      .select()
      .from(users)
      .where(and(eq(users.username, c.req.valid("param").username.toLowerCase()), eq(users.isBanned, false)))
      .limit(1);
    if (!u) throw notFound("Developer not found");

    const nowMs = c.get("deps").now();
    const [rows, [followers], viewerFollow] = await Promise.all([
      db.select().from(games).where(and(listable(), eq(games.ownerId, u.id))).orderBy(sql`${games.releaseAt} desc`),
      db.select({ n: sql<number>`count(*)` }).from(followsDevelopers).where(eq(followsDevelopers.developerId, u.id)),
      c.get("user")
        ? db
            .select({ one: sql`1` })
            .from(followsDevelopers)
            .where(and(eq(followsDevelopers.followerId, c.get("user").id), eq(followsDevelopers.developerId, u.id)))
            .limit(1)
        : Promise.resolve(null),
    ]);
    const page: DeveloperPage = {
      id: u.id,
      username: u.username,
      displayName: u.displayName,
      avatarUrl: u.avatarUrl,
      bio: u.bio,
      followerCount: Number(followers?.n ?? 0),
      games: await toCards(db, rows, nowMs),
      viewer: viewerFollow ? { following: viewerFollow.length > 0 } : undefined,
    };
    return c.json(page);
  });
