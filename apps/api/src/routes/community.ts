import { Hono } from "hono";
import { z } from "zod";
import { and, desc, eq, gte, inArray, isNotNull, ne, or, sql } from "@open-launcher/db/orm";
import {
  followsDevelopers,
  followsGames,
  friendships,
  gameMedia,
  games,
  libraryEntries,
  newsPosts,
  playSessions,
  profileShowcase,
  reports,
  reviewReplies,
  reviews,
  reviewVotes,
  users,
  type Db,
} from "@open-launcher/db";
import {
  friendRequestBody,
  newId,
  profilePatchBody,
  reportBody,
  reviewBody,
  reviewReplyBody,
  reviewVoteBody,
  showcaseBody,
  wilsonLowerBound,
  type FeedItem,
  type FriendState,
  type FriendsView,
  type MyReview,
  type Presence,
  type ProfileView,
  type UserSummary,
} from "@open-launcher/shared";
import type { AppEnv } from "../env";
import { ApiError, badRequest, forbidden, notFound } from "../lib/errors";
import { validate } from "../lib/validate";
import { optionalAuth, requireAuth } from "../middleware/auth";
import { RATE_LIMITS, rateLimit } from "../middleware/rate-limit";
import { developerSummaryCols, listable, toCards } from "../services/catalog";
import { findReachableGame } from "../services/game-detail";
import { notify } from "../services/notify";
import { bumpDailyStat } from "../services/stats";

const idParam = z.object({ id: z.string().min(1).max(120) });
const ONLINE_MS = 5 * 60_000;
const PLAYING_MAX_MS = 12 * 3_600_000;

type UserRow = typeof users.$inferSelect;

// ---------- helpers ----------

const pair = (a: string, b: string) => (a < b ? { low: a, high: b } : { low: b, high: a });

async function friendshipRow(db: Db, a: string, b: string) {
  const { low, high } = pair(a, b);
  const [row] = await db
    .select()
    .from(friendships)
    .where(and(eq(friendships.userLowId, low), eq(friendships.userHighId, high)))
    .limit(1);
  return row ?? null;
}

function friendStateOf(row: typeof friendships.$inferSelect | null, viewerId: string): FriendState {
  if (!row) return "none";
  if (row.status === "accepted") return "friends";
  if (row.status === "blocked") return "blocked";
  return row.requesterId === viewerId ? "request_sent" : "request_received";
}

async function friendIds(db: Db, userId: string): Promise<string[]> {
  const rows = await db
    .select({ low: friendships.userLowId, high: friendships.userHighId })
    .from(friendships)
    .where(and(eq(friendships.status, "accepted"), or(eq(friendships.userLowId, userId), eq(friendships.userHighId, userId))));
  return rows.map((r) => (r.low === userId ? r.high : r.low));
}

async function presenceOf(db: Db, list: UserRow[], nowMs: number, showGame: (u: UserRow) => boolean): Promise<Map<string, Presence>> {
  const gameIds = list
    .filter((u) => u.currentGameId && u.presenceUpdatedAt && nowMs - u.presenceUpdatedAt.getTime() < PLAYING_MAX_MS && showGame(u))
    .map((u) => u.currentGameId!);
  const gameRows = gameIds.length
    ? await db.select({ id: games.id, slug: games.slug, title: games.title }).from(games).where(inArray(games.id, gameIds))
    : [];
  const byId = new Map(gameRows.map((g) => [g.id, g]));
  return new Map(
    list.map((u) => {
      const playing =
        u.currentGameId && u.presenceUpdatedAt && nowMs - u.presenceUpdatedAt.getTime() < PLAYING_MAX_MS && showGame(u)
          ? byId.get(u.currentGameId) ?? null
          : null;
      const online = !!playing || (!!u.lastSeenAt && nowMs - u.lastSeenAt.getTime() < ONLINE_MS);
      return [u.id, { online, playing }];
    }),
  );
}

const summary = (u: UserRow) => ({ id: u.id, username: u.username, displayName: u.displayName, avatarUrl: u.avatarUrl });

async function coversFor(db: Db, ids: string[]) {
  if (!ids.length) return new Map<string, string>();
  const rows = await db
    .select({ gameId: gameMedia.gameId, url: gameMedia.url })
    .from(gameMedia)
    .where(and(inArray(gameMedia.gameId, ids), eq(gameMedia.type, "cover")));
  return new Map(rows.map((r) => [r.gameId, r.url]));
}

/** Recounts a game's review totals and rating score from the reviews table. */
async function refreshReviewCounters(db: Db, gameId: string) {
  const [row] = await db
    .select({
      total: sql<number>`count(*)`,
      positive: sql<number>`coalesce(sum(case when ${reviews.isPositive} then 1 else 0 end), 0)`,
    })
    .from(reviews)
    .where(and(eq(reviews.gameId, gameId), eq(reviews.isHidden, false)));
  const total = Number(row?.total ?? 0);
  const positive = Number(row?.positive ?? 0);
  await db
    .update(games)
    .set({ reviewTotal: total, reviewPositive: positive, ratingScore: wilsonLowerBound(positive, total) })
    .where(eq(games.id, gameId));
}

async function refreshVoteCounters(db: Db, reviewId: string) {
  const [row] = await db
    .select({
      up: sql<number>`coalesce(sum(case when ${reviewVotes.helpful} then 1 else 0 end), 0)`,
      down: sql<number>`coalesce(sum(case when ${reviewVotes.helpful} then 0 else 1 end), 0)`,
    })
    .from(reviewVotes)
    .where(eq(reviewVotes.reviewId, reviewId));
  await db
    .update(reviews)
    .set({ helpfulCount: Number(row?.up ?? 0), unhelpfulCount: Number(row?.down ?? 0) })
    .where(eq(reviews.id, reviewId));
}

// ---------- routes ----------

export const communityRoutes = new Hono<AppEnv>()
  // ----- reviews -----
  .get("/games/:id/my-review", requireAuth, validate("param", idParam), async (c) => {
    const db = c.get("db");
    const g = await findReachableGame(db, c.req.valid("param").id);
    if (!g) throw notFound("Game not found");
    const [r] = await db
      .select()
      .from(reviews)
      .where(and(eq(reviews.gameId, g.id), eq(reviews.userId, c.get("user").id)))
      .limit(1);
    const out: MyReview | null = r
      ? { id: r.id, isPositive: r.isPositive, body: r.body, createdAt: r.createdAt.getTime(), updatedAt: r.updatedAt.getTime() }
      : null;
    return c.json(out);
  })

  .put("/games/:id/review", requireAuth, rateLimit(RATE_LIMITS.review), validate("param", idParam), validate("json", reviewBody), async (c) => {
    const db = c.get("db");
    const userId = c.get("user").id;
    const nowMs = c.get("deps").now();
    const g = await findReachableGame(db, c.req.valid("param").id);
    if (!g) throw notFound("Game not found");
    if (g.ownerId === userId) throw forbidden("You can't review your own game");
    const [entry] = await db
      .select({ playtime: libraryEntries.playtimeMinutes })
      .from(libraryEntries)
      .where(and(eq(libraryEntries.userId, userId), eq(libraryEntries.gameId, g.id)))
      .limit(1);
    if (!entry) throw new ApiError(403, "not_in_library", "Get the game before reviewing it");
    const body = c.req.valid("json");
    const [existing] = await db
      .select()
      .from(reviews)
      .where(and(eq(reviews.gameId, g.id), eq(reviews.userId, userId)))
      .limit(1);
    if (existing) {
      await db
        .update(reviews)
        .set({ ...body, updatedAt: new Date(nowMs) })
        .where(eq(reviews.id, existing.id));
    } else {
      await db.insert(reviews).values({
        id: newId(nowMs),
        gameId: g.id,
        userId,
        ...body,
        playtimeAtReview: entry.playtime,
        createdAt: new Date(nowMs),
        updatedAt: new Date(nowMs),
      });
      await bumpDailyStat(db, g.id, body.isPositive ? "reviewsPositive" : "reviewsNegative", nowMs);
    }
    await refreshReviewCounters(db, g.id);
    return c.json({ ok: true }, existing ? 200 : 201);
  })

  .delete("/games/:id/review", requireAuth, validate("param", idParam), async (c) => {
    const db = c.get("db");
    const g = await findReachableGame(db, c.req.valid("param").id);
    if (!g) throw notFound("Game not found");
    await db.delete(reviews).where(and(eq(reviews.gameId, g.id), eq(reviews.userId, c.get("user").id)));
    await refreshReviewCounters(db, g.id);
    return c.json({ ok: true });
  })

  .put("/reviews/:id/vote", requireAuth, validate("param", idParam), validate("json", reviewVoteBody), async (c) => {
    const db = c.get("db");
    const userId = c.get("user").id;
    const id = c.req.valid("param").id;
    const [r] = await db.select({ userId: reviews.userId }).from(reviews).where(eq(reviews.id, id)).limit(1);
    if (!r) throw notFound("Review not found");
    if (r.userId === userId) throw badRequest("You can't vote on your own review");
    const helpful = c.req.valid("json").helpful;
    if (helpful === null) {
      await db.delete(reviewVotes).where(and(eq(reviewVotes.reviewId, id), eq(reviewVotes.userId, userId)));
    } else {
      await db
        .insert(reviewVotes)
        .values({ reviewId: id, userId, helpful })
        .onConflictDoUpdate({ target: [reviewVotes.reviewId, reviewVotes.userId], set: { helpful } });
    }
    await refreshVoteCounters(db, id);
    return c.json({ ok: true });
  })

  .put("/reviews/:id/reply", requireAuth, validate("param", idParam), validate("json", reviewReplyBody), async (c) => {
    const db = c.get("db");
    const me = c.get("user");
    const nowMs = c.get("deps").now();
    const [row] = await db
      .select({ r: reviews, ownerId: games.ownerId })
      .from(reviews)
      .innerJoin(games, eq(games.id, reviews.gameId))
      .where(eq(reviews.id, c.req.valid("param").id))
      .limit(1);
    if (!row) throw notFound("Review not found");
    if (row.ownerId !== me.id) throw forbidden("Only the game's developer can reply");
    const body = c.req.valid("json").body;
    const [had] = await db.select({ id: reviewReplies.reviewId }).from(reviewReplies).where(eq(reviewReplies.reviewId, row.r.id)).limit(1);
    await db
      .insert(reviewReplies)
      .values({ reviewId: row.r.id, authorId: me.id, body, createdAt: new Date(nowMs), updatedAt: new Date(nowMs) })
      .onConflictDoUpdate({ target: reviewReplies.reviewId, set: { body, updatedAt: new Date(nowMs) } });
    if (!had) await notify(db, [{ userId: row.r.userId, type: "review_reply", actorId: me.id, gameId: row.r.gameId, refId: row.r.id }], nowMs);
    return c.json({ ok: true });
  })

  .delete("/reviews/:id/reply", requireAuth, validate("param", idParam), async (c) => {
    const db = c.get("db");
    const [row] = await db
      .select({ ownerId: games.ownerId })
      .from(reviews)
      .innerJoin(games, eq(games.id, reviews.gameId))
      .where(eq(reviews.id, c.req.valid("param").id))
      .limit(1);
    if (!row) throw notFound("Review not found");
    if (row.ownerId !== c.get("user").id) throw forbidden();
    await db.delete(reviewReplies).where(eq(reviewReplies.reviewId, c.req.valid("param").id));
    return c.json({ ok: true });
  })

  // ----- profiles -----
  .get("/users/search", requireAuth, validate("query", z.object({ q: z.string().trim().min(1).max(60) })), async (c) => {
    const q = c.req.valid("query").q.toLowerCase().replace(/[%_]/g, "");
    const rows = await c
      .get("db")
      .select(developerSummaryCols)
      .from(users)
      .where(
        and(
          eq(users.isBanned, false),
          ne(users.id, c.get("user").id),
          or(sql`${users.username} like ${`${q}%`}`, sql`lower(${users.displayName}) like ${`%${q}%`}`),
        ),
      )
      .limit(10);
    return c.json(rows);
  })

  .get("/users/:username", optionalAuth, validate("param", z.object({ username: z.string().min(1).max(60) })), async (c) => {
    const db = c.get("db");
    const nowMs = c.get("deps").now();
    const viewer = c.get("user");
    const [u] = await db
      .select()
      .from(users)
      .where(and(eq(users.username, c.req.valid("param").username.toLowerCase()), eq(users.isBanned, false)))
      .limit(1);
    if (!u) throw notFound("User not found");
    const isSelf = viewer?.id === u.id;
    const fr = viewer && !isSelf ? await friendshipRow(db, viewer.id, u.id) : null;
    const friendState: FriendState = isSelf ? "self" : viewer ? friendStateOf(fr, viewer.id) : "none";

    const [[counts], [rcount], friendsList, [pub], showRows, recentRows, reviewRows] = await Promise.all([
      db
        .select({ n: sql<number>`count(*)`, mins: sql<number>`coalesce(sum(${libraryEntries.playtimeMinutes}), 0)` })
        .from(libraryEntries)
        .where(eq(libraryEntries.userId, u.id)),
      db.select({ n: sql<number>`count(*)` }).from(reviews).where(and(eq(reviews.userId, u.id), eq(reviews.isHidden, false))),
      friendIds(db, u.id),
      db.select({ n: sql<number>`count(*)` }).from(games).where(and(eq(games.ownerId, u.id), listable())),
      db
        .select({ g: games })
        .from(profileShowcase)
        .innerJoin(games, eq(games.id, profileShowcase.gameId))
        .where(and(eq(profileShowcase.userId, u.id), listable()))
        .orderBy(profileShowcase.sortOrder),
      db
        .select({ g: games, mins: libraryEntries.playtimeMinutes, last: libraryEntries.lastPlayedAt })
        .from(libraryEntries)
        .innerJoin(games, eq(games.id, libraryEntries.gameId))
        .where(and(eq(libraryEntries.userId, u.id), isNotNull(libraryEntries.lastPlayedAt), listable()))
        .orderBy(desc(libraryEntries.lastPlayedAt))
        .limit(5),
      db
        .select({ r: reviews, g: { id: games.id, slug: games.slug, title: games.title } })
        .from(reviews)
        .innerJoin(games, eq(games.id, reviews.gameId))
        .where(and(eq(reviews.userId, u.id), eq(reviews.isHidden, false), listable()))
        .orderBy(desc(reviews.createdAt))
        .limit(5),
    ]);
    const [showcase, recentCards, covers, presence] = await Promise.all([
      toCards(db, showRows.map((s) => s.g), nowMs),
      toCards(db, recentRows.map((r) => r.g), nowMs),
      coversFor(db, reviewRows.map((r) => r.g.id)),
      presenceOf(db, [u], nowMs, () => isSelf || friendState === "friends"),
    ]);
    const out: ProfileView = {
      ...summary(u),
      bio: u.bio,
      createdAt: u.createdAt.getTime(),
      role: u.role,
      presence: presence.get(u.id)!,
      friendState,
      stats: {
        games: Number(counts?.n ?? 0),
        playtimeMinutes: Number(counts?.mins ?? 0),
        reviews: Number(rcount?.n ?? 0),
        friends: friendsList.length,
        published: Number(pub?.n ?? 0),
      },
      showcase,
      recentlyPlayed: recentRows.map((r, i) => ({ game: recentCards[i]!, playtimeMinutes: r.mins, lastPlayedAt: r.last!.getTime() })),
      reviews: reviewRows.map((r) => ({
        game: { ...r.g, coverUrl: covers.get(r.g.id) ?? null },
        isPositive: r.r.isPositive,
        body: r.r.body,
        createdAt: r.r.createdAt.getTime(),
      })),
    };
    return c.json(out);
  })

  .patch("/me", requireAuth, validate("json", profilePatchBody), async (c) => {
    await c
      .get("db")
      .update(users)
      .set({ ...c.req.valid("json"), updatedAt: new Date(c.get("deps").now()) })
      .where(eq(users.id, c.get("user").id));
    return c.json({ ok: true });
  })

  .put("/me/showcase", requireAuth, validate("json", showcaseBody), async (c) => {
    const db = c.get("db");
    const userId = c.get("user").id;
    const ids = [...new Set(c.req.valid("json").gameIds)];
    const owned = ids.length
      ? (await db.select({ id: libraryEntries.gameId }).from(libraryEntries).where(and(eq(libraryEntries.userId, userId), inArray(libraryEntries.gameId, ids)))).map((r) => r.id)
      : [];
    await db.delete(profileShowcase).where(eq(profileShowcase.userId, userId));
    const keep = ids.filter((id) => owned.includes(id));
    if (keep.length) await db.insert(profileShowcase).values(keep.map((gameId, i) => ({ userId, gameId, sortOrder: i })));
    return c.json({ ok: true });
  })

  // ----- friends -----
  .get("/friends", requireAuth, async (c) => {
    const db = c.get("db");
    const me = c.get("user").id;
    const nowMs = c.get("deps").now();
    const rows = await db
      .select()
      .from(friendships)
      .where(and(inArray(friendships.status, ["accepted", "pending"]), or(eq(friendships.userLowId, me), eq(friendships.userHighId, me))));
    const otherIds = rows.map((r) => (r.userLowId === me ? r.userHighId : r.userLowId));
    const people = otherIds.length ? await db.select().from(users).where(and(inArray(users.id, otherIds), eq(users.isBanned, false))) : [];
    const accepted = new Set(rows.filter((r) => r.status === "accepted").map((r) => (r.userLowId === me ? r.userHighId : r.userLowId)));
    const presence = await presenceOf(db, people, nowMs, (u) => accepted.has(u.id));
    const view = (u: UserRow): UserSummary => ({ ...summary(u), presence: accepted.has(u.id) ? presence.get(u.id) : undefined });
    const byId = new Map(people.map((p) => [p.id, p]));
    const out: FriendsView = { friends: [], incoming: [], outgoing: [] };
    for (const r of rows) {
      const other = byId.get(r.userLowId === me ? r.userHighId : r.userLowId);
      if (!other) continue;
      if (r.status === "accepted") out.friends.push(view(other));
      else if (r.requesterId === me) out.outgoing.push(view(other));
      else out.incoming.push(view(other));
    }
    out.friends.sort((a, b) => Number(!!b.presence?.playing) - Number(!!a.presence?.playing) || Number(!!b.presence?.online) - Number(!!a.presence?.online) || a.displayName.localeCompare(b.displayName));
    return c.json(out);
  })

  .post("/friends/requests", requireAuth, validate("json", friendRequestBody), async (c) => {
    const db = c.get("db");
    const me = c.get("user").id;
    const nowMs = c.get("deps").now();
    const [other] = await db
      .select()
      .from(users)
      .where(and(eq(users.username, c.req.valid("json").username.toLowerCase().replace(/^@/, "")), eq(users.isBanned, false)))
      .limit(1);
    if (!other) throw notFound("No user with that name");
    if (other.id === me) throw badRequest("That's you");
    const row = await friendshipRow(db, me, other.id);
    if (row?.status === "accepted") return c.json({ state: "friends" satisfies FriendState });
    if (row?.status === "blocked") throw forbidden("You can't add this user");
    if (row?.status === "pending" && row.requesterId !== me) {
      // They already asked us: accept.
      await db.update(friendships).set({ status: "accepted", respondedAt: new Date(nowMs) }).where(eq(friendships.id, row.id));
      await notify(db, [{ userId: other.id, type: "friend_accepted", actorId: me }], nowMs);
      return c.json({ state: "friends" satisfies FriendState });
    }
    if (!row) {
      const { low, high } = pair(me, other.id);
      await db.insert(friendships).values({ id: newId(nowMs), userLowId: low, userHighId: high, requesterId: me, createdAt: new Date(nowMs) });
      await notify(db, [{ userId: other.id, type: "friend_request", actorId: me }], nowMs);
    }
    return c.json({ state: "request_sent" satisfies FriendState }, 201);
  })

  .post("/friends/:id/accept", requireAuth, validate("param", idParam), async (c) => {
    const db = c.get("db");
    const me = c.get("user").id;
    const nowMs = c.get("deps").now();
    const row = await friendshipRow(db, me, c.req.valid("param").id);
    if (!row || row.status !== "pending" || row.requesterId === me) throw notFound("No friend request from this user");
    await db.update(friendships).set({ status: "accepted", respondedAt: new Date(nowMs) }).where(eq(friendships.id, row.id));
    await notify(db, [{ userId: row.requesterId, type: "friend_accepted", actorId: me }], nowMs);
    return c.json({ state: "friends" satisfies FriendState });
  })

  /** Unfriend, decline a request or cancel one you sent. */
  .delete("/friends/:id", requireAuth, validate("param", idParam), async (c) => {
    const db = c.get("db");
    const row = await friendshipRow(db, c.get("user").id, c.req.valid("param").id);
    if (row && row.status !== "blocked") await db.delete(friendships).where(eq(friendships.id, row.id));
    return c.json({ state: "none" satisfies FriendState });
  })

  .post("/friends/:id/block", requireAuth, validate("param", idParam), async (c) => {
    const db = c.get("db");
    const me = c.get("user").id;
    const other = c.req.valid("param").id;
    if (other === me) throw badRequest("That's you");
    const nowMs = c.get("deps").now();
    const row = await friendshipRow(db, me, other);
    if (row) {
      await db.update(friendships).set({ status: "blocked", requesterId: me, respondedAt: new Date(nowMs) }).where(eq(friendships.id, row.id));
    } else {
      const { low, high } = pair(me, other);
      await db.insert(friendships).values({ id: newId(nowMs), userLowId: low, userHighId: high, requesterId: me, status: "blocked", createdAt: new Date(nowMs) });
    }
    return c.json({ state: "blocked" satisfies FriendState });
  })

  .post("/friends/:id/unblock", requireAuth, validate("param", idParam), async (c) => {
    const db = c.get("db");
    const me = c.get("user").id;
    const row = await friendshipRow(db, me, c.req.valid("param").id);
    if (row?.status === "blocked" && row.requesterId === me) await db.delete(friendships).where(eq(friendships.id, row.id));
    return c.json({ state: "none" satisfies FriendState });
  })

  // ----- activity feed -----
  .get("/feed", requireAuth, async (c) => {
    const db = c.get("db");
    const me = c.get("user").id;
    const nowMs = c.get("deps").now();
    const since = new Date(nowMs - 30 * 86_400_000);
    const friends = await friendIds(db, me);
    const [followedGames, followedDevs] = await Promise.all([
      db.select({ id: followsGames.gameId }).from(followsGames).where(eq(followsGames.userId, me)),
      db.select({ id: followsDevelopers.developerId }).from(followsDevelopers).where(eq(followsDevelopers.followerId, me)),
    ]);
    const people = [...new Set([...friends, ...followedDevs.map((d) => d.id)])];
    const gameCols = { id: games.id, slug: games.slug, title: games.title };

    const [played, reviewed, published, news] = await Promise.all([
      friends.length
        ? db
            .select({ s: playSessions, user: developerSummaryCols, game: gameCols })
            .from(playSessions)
            .innerJoin(users, eq(users.id, playSessions.userId))
            .innerJoin(games, eq(games.id, playSessions.gameId))
            .where(and(inArray(playSessions.userId, friends), gte(playSessions.endedAt, since), listable()))
            .orderBy(desc(playSessions.endedAt))
            .limit(40)
        : [],
      friends.length
        ? db
            .select({ r: reviews, user: developerSummaryCols, game: gameCols })
            .from(reviews)
            .innerJoin(users, eq(users.id, reviews.userId))
            .innerJoin(games, eq(games.id, reviews.gameId))
            .where(and(inArray(reviews.userId, friends), eq(reviews.isHidden, false), gte(reviews.createdAt, since), listable()))
            .orderBy(desc(reviews.createdAt))
            .limit(20)
        : [],
      people.length
        ? db
            .select({ at: games.publishedAt, user: developerSummaryCols, game: gameCols })
            .from(games)
            .innerJoin(users, eq(users.id, games.ownerId))
            .where(and(inArray(games.ownerId, people), gte(games.publishedAt, since), listable()))
            .orderBy(desc(games.publishedAt))
            .limit(20)
        : [],
      followedGames.length
        ? db
            .select({ n: newsPosts, user: developerSummaryCols, game: gameCols })
            .from(newsPosts)
            .innerJoin(users, eq(users.id, newsPosts.authorId))
            .innerJoin(games, eq(games.id, newsPosts.gameId))
            .where(and(inArray(newsPosts.gameId, followedGames.map((g) => g.id)), eq(newsPosts.isHidden, false), gte(newsPosts.createdAt, since), listable()))
            .orderBy(desc(newsPosts.createdAt))
            .limit(20)
        : [],
    ]);
    const covers = await coversFor(db, [...new Set([...played, ...reviewed, ...published, ...news].map((r) => r.game.id))]);
    const game = (g: { id: string; slug: string; title: string }) => ({ ...g, coverUrl: covers.get(g.id) ?? null });

    // One "played" entry per friend and game (sum of recent sessions).
    const playedMap = new Map<string, Extract<FeedItem, { kind: "played" }>>();
    for (const p of played) {
      const key = `${p.user.id}:${p.game.id}`;
      const cur = playedMap.get(key);
      if (cur) cur.minutes += p.s.minutes;
      else playedMap.set(key, { kind: "played", at: p.s.endedAt.getTime(), user: p.user, game: game(p.game), minutes: p.s.minutes });
    }
    const items: FeedItem[] = [
      ...playedMap.values(),
      ...reviewed.map((r) => ({ kind: "review" as const, at: r.r.createdAt.getTime(), user: r.user, game: game(r.game), isPositive: r.r.isPositive, body: r.r.body.slice(0, 400) })),
      ...published.map((p) => ({ kind: "published" as const, at: p.at!.getTime(), user: p.user, game: game(p.game) })),
      ...news.map((n) => ({ kind: "news" as const, at: n.n.createdAt.getTime(), user: n.user, game: game(n.game), title: n.n.title, postId: n.n.id })),
    ];
    items.sort((a, b) => b.at - a.at);
    return c.json(items.slice(0, 60));
  })

  // ----- reports -----
  .post("/reports", requireAuth, rateLimit(RATE_LIMITS.report), validate("json", reportBody), async (c) => {
    const db = c.get("db");
    const body = c.req.valid("json");
    const nowMs = c.get("deps").now();
    const me = c.get("user").id;
    const [dupe] = await db
      .select({ id: reports.id })
      .from(reports)
      .where(and(eq(reports.reporterId, me), eq(reports.targetType, body.targetType), eq(reports.targetId, body.targetId), eq(reports.status, "open")))
      .limit(1);
    if (!dupe) await db.insert(reports).values({ id: newId(nowMs), reporterId: me, ...body, createdAt: new Date(nowMs) });
    return c.json({ ok: true }, 201);
  });
