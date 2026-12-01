import { Hono } from "hono";
import { z } from "zod";
import { and, desc, eq, inArray, isNull, lt, sql } from "@open-launcher/db/orm";
import { followsDevelopers, followsGames, gameMedia, games, notifications, users, wishlists } from "@open-launcher/db";
import type { NotificationView } from "@open-launcher/shared";
import type { AppEnv } from "../env";
import { badRequest, notFound } from "../lib/errors";
import { validate } from "../lib/validate";
import { requireAuth } from "../middleware/auth";
import { developerSummaryCols, listable, toCards } from "../services/catalog";
import { findReachableGame } from "../services/game-detail";
import { processDueReleases } from "../services/notify";
import { bumpDailyStat } from "../services/stats";

const idParam = z.object({ id: z.string().min(1).max(120) });

type Toggle = "wishlist" | "follow";

/** Adds/removes a wishlist or follow row and keeps the game's counter and daily stats in step. */
async function toggleGame(c: { get: AppEnvGet }, idOrSlug: string, kind: Toggle, on: boolean) {
  const db = c.get("db");
  const userId = c.get("user").id;
  const nowMs = c.get("deps").now();
  const g = await findReachableGame(db, idOrSlug);
  if (!g) throw notFound("Game not found");
  const table = kind === "wishlist" ? wishlists : followsGames;
  const counter = kind === "wishlist" ? games.wishlistCount : games.followerCount;
  const counterKey = kind === "wishlist" ? "wishlistCount" : "followerCount";
  const stat = kind === "wishlist" ? "wishlists" : "followers";

  const changed = on
    ? await db.insert(table).values({ userId, gameId: g.id, createdAt: new Date(nowMs) }).onConflictDoNothing().returning({ g: table.gameId })
    : await db.delete(table).where(and(eq(table.userId, userId), eq(table.gameId, g.id))).returning({ g: table.gameId });
  if (changed.length) {
    const delta = on ? 1 : -1;
    await db
      .update(games)
      .set({ [counterKey]: sql`max(0, ${counter} + ${delta})` })
      .where(eq(games.id, g.id));
    await bumpDailyStat(db, g.id, stat, nowMs, delta);
  }
  return { [kind === "wishlist" ? "wishlisted" : "following"]: on };
}
type AppEnvGet = <K extends keyof AppEnv["Variables"]>(k: K) => AppEnv["Variables"][K];

export const socialRoutes = new Hono<AppEnv>()
  .put("/games/:id/wishlist", requireAuth, validate("param", idParam), async (c) =>
    c.json(await toggleGame(c, c.req.valid("param").id, "wishlist", true)),
  )
  .delete("/games/:id/wishlist", requireAuth, validate("param", idParam), async (c) =>
    c.json(await toggleGame(c, c.req.valid("param").id, "wishlist", false)),
  )
  .put("/games/:id/follow", requireAuth, validate("param", idParam), async (c) =>
    c.json(await toggleGame(c, c.req.valid("param").id, "follow", true)),
  )
  .delete("/games/:id/follow", requireAuth, validate("param", idParam), async (c) =>
    c.json(await toggleGame(c, c.req.valid("param").id, "follow", false)),
  )

  .put("/developers/:id/follow", requireAuth, validate("param", idParam), async (c) => {
    const db = c.get("db");
    const me = c.get("user").id;
    const id = c.req.valid("param").id;
    if (id === me) throw badRequest("You can't follow yourself");
    const [dev] = await db.select({ id: users.id }).from(users).where(eq(users.id, id)).limit(1);
    if (!dev) throw notFound("Developer not found");
    await db.insert(followsDevelopers).values({ followerId: me, developerId: id }).onConflictDoNothing();
    return c.json({ following: true });
  })
  .delete("/developers/:id/follow", requireAuth, validate("param", idParam), async (c) => {
    await c
      .get("db")
      .delete(followsDevelopers)
      .where(and(eq(followsDevelopers.followerId, c.get("user").id), eq(followsDevelopers.developerId, c.req.valid("param").id)));
    return c.json({ following: false });
  })

  .get("/wishlist", requireAuth, async (c) => {
    const db = c.get("db");
    const rows = await db
      .select({ game: games })
      .from(wishlists)
      .innerJoin(games, eq(games.id, wishlists.gameId))
      .where(and(eq(wishlists.userId, c.get("user").id), listable()))
      .orderBy(desc(wishlists.createdAt));
    return c.json(await toCards(db, rows.map((r) => r.game), c.get("deps").now()));
  })

  // ----- notifications -----
  .get(
    "/notifications",
    requireAuth,
    validate("query", z.object({ before: z.coerce.number().int().positive().optional(), limit: z.coerce.number().int().min(1).max(50).default(20) })),
    async (c) => {
      const db = c.get("db");
      const nowMs = c.get("deps").now();
      await processDueReleases(db, nowMs);
      const q = c.req.valid("query");
      const rows = await db
        .select({ n: notifications, actor: developerSummaryCols })
        .from(notifications)
        .leftJoin(users, eq(users.id, notifications.actorId))
        .where(
          and(eq(notifications.userId, c.get("user").id), q.before ? lt(notifications.createdAt, new Date(q.before)) : undefined),
        )
        .orderBy(desc(notifications.createdAt))
        .limit(q.limit + 1);
      const page = rows.slice(0, q.limit);
      const gameIds = [...new Set(page.map((r) => r.n.gameId).filter((x): x is string => !!x))];
      const [gameRows, covers] = gameIds.length
        ? await Promise.all([
            db.select({ id: games.id, slug: games.slug, title: games.title }).from(games).where(inArray(games.id, gameIds)),
            db
              .select({ gameId: gameMedia.gameId, url: gameMedia.url })
              .from(gameMedia)
              .where(and(inArray(gameMedia.gameId, gameIds), eq(gameMedia.type, "cover"))),
          ])
        : [[], []];
      const gameBy = new Map(gameRows.map((g) => [g.id, g]));
      const coverBy = new Map(covers.map((m) => [m.gameId, m.url]));
      const items: NotificationView[] = page.map(({ n, actor }) => {
        const g = n.gameId ? gameBy.get(n.gameId) : undefined;
        return {
          id: n.id,
          type: n.type,
          createdAt: n.createdAt.getTime(),
          read: n.readAt !== null,
          actor: actor?.id ? actor : null,
          game: g ? { ...g, coverUrl: coverBy.get(g.id) ?? null } : null,
          refId: n.refId,
        };
      });
      const last = page[page.length - 1];
      return c.json({ items, nextCursor: rows.length > q.limit && last ? String(last.n.createdAt.getTime()) : null });
    },
  )
  /** Polled by the app about once a minute; doubles as the "online" heartbeat. */
  .get("/notifications/unread-count", requireAuth, async (c) => {
    const db = c.get("db");
    const nowMs = c.get("deps").now();
    await db.update(users).set({ lastSeenAt: new Date(nowMs) }).where(eq(users.id, c.get("user").id));
    await processDueReleases(db, nowMs);
    const [row] = await db
      .select({ n: sql<number>`count(*)` })
      .from(notifications)
      .where(and(eq(notifications.userId, c.get("user").id), isNull(notifications.readAt)));
    return c.json({ count: Number(row?.n ?? 0) });
  })
  .post(
    "/notifications/read",
    requireAuth,
    validate("json", z.object({ ids: z.array(z.string().max(64)).max(100).optional() })),
    async (c) => {
      const ids = c.req.valid("json").ids;
      await c
        .get("db")
        .update(notifications)
        .set({ readAt: new Date(c.get("deps").now()) })
        .where(
          and(
            eq(notifications.userId, c.get("user").id),
            isNull(notifications.readAt),
            ids ? inArray(notifications.id, ids) : undefined,
          ),
        );
      return c.json({ ok: true });
    },
  );
