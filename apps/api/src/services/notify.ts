import { and, eq, inArray, isNotNull, isNull, lte, ne } from "@open-launcher/db/orm";
import { followsGames, games, libraryEntries, notifications, wishlists, type Db } from "@open-launcher/db";
import { newId, type NotificationType } from "@open-launcher/shared";

interface NewNotification {
  userId: string;
  type: NotificationType;
  actorId?: string | null;
  gameId?: string | null;
  refId?: string | null;
  data?: Record<string, unknown> | null;
}

/** Inserts notifications in chunks (SQLite has a bound-parameter limit). */
export async function notify(db: Db, rows: NewNotification[], nowMs: number) {
  for (let i = 0; i < rows.length; i += 200) {
    await db.insert(notifications).values(
      rows.slice(i, i + 200).map((r) => ({
        id: newId(nowMs),
        userId: r.userId,
        type: r.type,
        actorId: r.actorId ?? null,
        gameId: r.gameId ?? null,
        refId: r.refId ?? null,
        data: r.data ?? null,
        createdAt: new Date(nowMs),
      })),
    );
  }
}

/** Everyone with the game in their library hears about a new version. */
export async function notifyGameUpdated(db: Db, gameId: string, versionId: string, actorId: string, nowMs: number) {
  const owners = await db
    .select({ userId: libraryEntries.userId })
    .from(libraryEntries)
    .where(and(eq(libraryEntries.gameId, gameId), ne(libraryEntries.userId, actorId)));
  await notify(db, owners.map((o) => ({ userId: o.userId, type: "game_updated", actorId, gameId, refId: versionId })), nowMs);
}

/** Followers of a game hear about its announcements. */
export async function notifyNews(db: Db, gameId: string, postId: string, actorId: string, nowMs: number) {
  const fans = await db
    .select({ userId: followsGames.userId })
    .from(followsGames)
    .where(and(eq(followsGames.gameId, gameId), ne(followsGames.userId, actorId)));
  await notify(db, fans.map((f) => ({ userId: f.userId, type: "news", actorId, gameId, refId: postId })), nowMs);
}

/**
 * Tells wishlisters when a game they wanted is out. Runs lazily (from notification reads),
 * so no cron is needed; each game is processed once thanks to release_notified_at.
 */
export async function processDueReleases(db: Db, nowMs: number) {
  const due = await db
    .select({ id: games.id, ownerId: games.ownerId })
    .from(games)
    .where(
      and(
        isNull(games.releaseNotifiedAt),
        isNotNull(games.publishedAt),
        lte(games.releaseAt, new Date(nowMs)),
        inArray(games.status, ["published", "unlisted"]),
      ),
    )
    .limit(20);
  for (const g of due) {
    // Claim the game first so two concurrent requests don't both notify.
    const claimed = await db
      .update(games)
      .set({ releaseNotifiedAt: new Date(nowMs) })
      .where(and(eq(games.id, g.id), isNull(games.releaseNotifiedAt)))
      .returning({ id: games.id });
    if (!claimed.length) continue;
    const fans = await db
      .select({ userId: wishlists.userId })
      .from(wishlists)
      .where(and(eq(wishlists.gameId, g.id), isNull(wishlists.notifiedAt)));
    await notify(db, fans.map((f) => ({ userId: f.userId, type: "game_released", gameId: g.id, actorId: g.ownerId })), nowMs);
    await db.update(wishlists).set({ notifiedAt: new Date(nowMs) }).where(eq(wishlists.gameId, g.id));
  }
}
