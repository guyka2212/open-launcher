import { sql } from "@open-launcher/db/orm";
import { gameStatsDaily, rateLimits, type Db } from "@open-launcher/db";

type Counter = "views" | "downloads" | "wishlists" | "followers" | "playtimeMinutes" | "reviewsPositive" | "reviewsNegative";

export const utcDay = (nowMs: number) => new Date(nowMs).toISOString().slice(0, 10);

/** Adds `by` to one daily counter for a game (upsert). */
export async function bumpDailyStat(db: Db, gameId: string, field: Counter, nowMs: number, by = 1) {
  const col = gameStatsDaily[field];
  await db
    .insert(gameStatsDaily)
    .values({ gameId, day: utcDay(nowMs), [field]: by })
    .onConflictDoUpdate({
      target: [gameStatsDaily.gameId, gameStatsDaily.day],
      set: { [field]: sql`${col} + ${by}` },
    });
}

/**
 * True the first time `key` is seen today. Reuses the rate-limit table as a
 * per-day "seen" set, so a page view or download is counted once per viewer per day.
 */
export async function firstToday(db: Db, key: string, nowMs: number): Promise<boolean> {
  const day = Math.floor(nowMs / 86_400_000) * 86_400_000;
  const [row] = await db
    .insert(rateLimits)
    .values({ key: `seen:${key}`, windowStart: day, count: 1 })
    .onConflictDoUpdate({
      target: [rateLimits.key, rateLimits.windowStart],
      set: { count: sql`${rateLimits.count} + 1` },
    })
    .returning({ count: rateLimits.count });
  return row?.count === 1;
}
