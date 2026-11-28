import { and, asc, desc, eq, gt, inArray, isNotNull, isNull, lte, or, sql, type SQL } from "@open-launcher/db/orm";
import { gameMedia, games, gameTags, tags, users, type Db } from "@open-launcher/db";
import {
  reviewLabel,
  toFtsQuery,
  type GameCard,
  type Page,
  type Platform,
  type ReviewSummary,
  type SuggestItem,
  type TagWithCount,
  type gameSearchQuery,
} from "@open-launcher/shared";
import type { z } from "zod";

type GameRow = typeof games.$inferSelect;

/** Games anyone may see in listings. */
export const listable = () => and(eq(games.status, "published"), eq(games.isHidden, false));
/** Games reachable by direct link (unlisted included). */
export const reachable = () =>
  and(inArray(games.status, ["published", "unlisted"]), eq(games.isHidden, false));

export const isReleased = (nowMs: number) => or(isNull(games.releaseAt), lte(games.releaseAt, new Date(nowMs)));
export const isUpcomingCond = (nowMs: number) => and(isNotNull(games.releaseAt), gt(games.releaseAt, new Date(nowMs)));

export function gameIsUpcoming(g: Pick<GameRow, "releaseAt">, nowMs: number): boolean {
  return g.releaseAt !== null && g.releaseAt.getTime() > nowMs;
}

export function reviewSummary(positive: number, total: number): ReviewSummary {
  return {
    positive,
    total,
    percent: total > 0 ? Math.round((positive / total) * 100) : null,
    label: reviewLabel(positive, total),
  };
}

export function platformsOf(g: GameRow): Platform[] {
  const out: Platform[] = [];
  if (g.platformsWindows) out.push("windows");
  if (g.platformsMacos) out.push("macos");
  if (g.platformsLinux) out.push("linux");
  if (g.platformsAndroid) out.push("android");
  return out;
}

/** Builds cards for rows, keeping the input order. Two extra queries (media, tags) for any count. */
export async function toCards(db: Db, rows: GameRow[], nowMs: number): Promise<GameCard[]> {
  if (rows.length === 0) return [];
  const ids = rows.map((r) => r.id);
  const [media, tagRows] = await Promise.all([
    db
      .select({ gameId: gameMedia.gameId, type: gameMedia.type, url: gameMedia.url })
      .from(gameMedia)
      .where(and(inArray(gameMedia.gameId, ids), inArray(gameMedia.type, ["cover", "header"]))),
    db
      .select({ gameId: gameTags.gameId, name: tags.name, isPreset: tags.isPreset })
      .from(gameTags)
      .innerJoin(tags, eq(tags.id, gameTags.tagId))
      .where(inArray(gameTags.gameId, ids)),
  ]);
  const cover = new Map<string, string>();
  const header = new Map<string, string>();
  for (const m of media) (m.type === "cover" ? cover : header).set(m.gameId, m.url);
  const tagMap = new Map<string, string[]>();
  for (const t of tagRows) {
    const list = tagMap.get(t.gameId) ?? [];
    list.push(t.name);
    tagMap.set(t.gameId, list);
  }

  return rows.map((g) => ({
    id: g.id,
    slug: g.slug,
    title: g.title,
    shortDescription: g.shortDescription,
    coverUrl: cover.get(g.id) ?? null,
    headerUrl: header.get(g.id) ?? null,
    tags: (tagMap.get(g.id) ?? []).slice(0, 6),
    platforms: platformsOf(g),
    releaseAt: g.releaseAt?.getTime() ?? null,
    isUpcoming: gameIsUpcoming(g, nowMs),
    reviews: reviewSummary(g.reviewPositive, g.reviewTotal),
    downloadCount: g.downloadCount,
    wishlistCount: g.wishlistCount,
  }));
}

export async function tagsWithCounts(db: Db, limit = 100): Promise<TagWithCount[]> {
  const rows = await db
    .select({ slug: tags.slug, name: tags.name, count: sql<number>`count(${games.id})` })
    .from(tags)
    .innerJoin(gameTags, eq(gameTags.tagId, tags.id))
    .innerJoin(games, and(eq(games.id, gameTags.gameId), listable()))
    .groupBy(tags.id)
    .orderBy(desc(sql`count(${games.id})`), asc(tags.name))
    .limit(limit);
  return rows.map((r) => ({ ...r, count: Number(r.count) }));
}

export async function storeHome(db: Db, nowMs: number) {
  const base = listable();
  const pick = (where: SQL | undefined, order: SQL[], limit: number) =>
    db.select().from(games).where(where).orderBy(...order).limit(limit);

  const [featuredRows, newRows, soonRows, popularRows, topRows, tagList] = await Promise.all([
    pick(and(base, isNotNull(games.featuredRank)), [asc(games.featuredRank)], 6),
    pick(and(base, isReleased(nowMs)), [desc(games.releaseAt)], 12),
    pick(and(base, isUpcomingCond(nowMs)), [asc(games.releaseAt)], 12),
    pick(and(base, isReleased(nowMs)), [desc(games.popularityScore), desc(games.downloadCount)], 12),
    pick(and(base, isReleased(nowMs), gt(games.reviewTotal, 0)), [desc(games.ratingScore)], 12),
    tagsWithCounts(db, 24),
  ]);

  // No hand-picked games yet: feature the most popular ones.
  const featured = featuredRows.length > 0 ? featuredRows : popularRows.slice(0, 6);
  const [f, n, c, p, t] = await Promise.all(
    [featured, newRows, soonRows, popularRows, topRows].map((rows) => toCards(db, rows, nowMs)),
  );
  return { featured: f!, newReleases: n!, comingSoon: c!, popularThisWeek: p!, topRated: t!, tags: tagList };
}

/** FTS lookup: matching game ids ordered by relevance (title weighted highest). */
async function ftsMatch(db: Db, q: string, limit: number): Promise<string[] | null> {
  const match = toFtsQuery(q);
  if (!match) return null;
  const rows = await db.all<{ game_id: string }>(
    sql`SELECT game_id FROM games_fts WHERE games_fts MATCH ${match} ORDER BY bm25(games_fts, 0, 10.0, 2.0, 4.0) LIMIT ${limit}`,
  );
  return rows.map((r) => r.game_id);
}

export async function searchGames(
  db: Db,
  query: z.output<typeof gameSearchQuery>,
  nowMs: number,
): Promise<Page<GameCard>> {
  const conds: (SQL | undefined)[] = [listable()];
  let ftsIds: string[] | null = null;

  if (query.q) {
    ftsIds = await ftsMatch(db, query.q, 500);
    if (ftsIds === null || ftsIds.length === 0) return { items: [], nextCursor: null, total: 0 };
    conds.push(inArray(games.id, ftsIds));
  }
  if (query.tags?.length) {
    const wanted = [...new Set(query.tags.map((t) => t.toLowerCase()))];
    conds.push(
      inArray(
        games.id,
        db
          .select({ id: gameTags.gameId })
          .from(gameTags)
          .innerJoin(tags, eq(tags.id, gameTags.tagId))
          .where(inArray(tags.slug, wanted))
          .groupBy(gameTags.gameId)
          .having(sql`count(*) = ${wanted.length}`),
      ),
    );
  }
  if (query.platform) {
    const col = {
      windows: games.platformsWindows,
      linux: games.platformsLinux,
      macos: games.platformsMacos,
      android: games.platformsAndroid,
    }[query.platform];
    conds.push(eq(col, true));
  }
  if (query.release === "released") conds.push(isReleased(nowMs));
  if (query.release === "upcoming") conds.push(isUpcomingCond(nowMs));
  if (query.minRating !== undefined && query.minRating > 0) {
    conds.push(and(gt(games.reviewTotal, 0), sql`${games.reviewPositive} * 100 >= ${query.minRating} * ${games.reviewTotal}`));
  }

  const where = and(...conds);
  const offset = query.cursor ? Number(query.cursor) : 0;
  const limit = query.limit;

  const [{ total }] = (await db.select({ total: sql<number>`count(*)` }).from(games).where(where)) as [{ total: number }];

  let rows: GameRow[];
  if (query.sort === "relevance" && ftsIds) {
    // Relevance order comes from FTS; fetch all matches (≤500), then page in memory.
    const all = await db.select().from(games).where(where);
    const rank = new Map(ftsIds.map((id, i) => [id, i]));
    all.sort((a, b) => rank.get(a.id)! - rank.get(b.id)!);
    rows = all.slice(offset, offset + limit);
  } else {
    const order: SQL[] = {
      relevance: [desc(games.popularityScore), desc(games.downloadCount)],
      newest: [desc(games.publishedAt)],
      downloads: [desc(games.downloadCount)],
      rating: [desc(games.ratingScore)],
      release_date: [desc(games.releaseAt)],
    }[query.sort];
    rows = await db.select().from(games).where(where).orderBy(...order, asc(games.id)).limit(limit).offset(offset);
  }

  const next = offset + rows.length;
  return {
    items: await toCards(db, rows, nowMs),
    nextCursor: next < Number(total) ? String(next) : null,
    total: Number(total),
  };
}

export async function suggestGames(db: Db, q: string, nowMs: number): Promise<SuggestItem[]> {
  const ids = await ftsMatch(db, q, 30);
  if (!ids?.length) return [];
  const rows = await db.select().from(games).where(and(listable(), inArray(games.id, ids)));
  const rank = new Map(ids.map((id, i) => [id, i]));
  rows.sort((a, b) => rank.get(a.id)! - rank.get(b.id)!);
  const cards = await toCards(db, rows.slice(0, 8), nowMs);
  return cards.map((c) => ({ id: c.id, slug: c.slug, title: c.title, coverUrl: c.coverUrl, isUpcoming: c.isUpcoming }));
}

/** "More like this": most shared tags first, then popularity. */
export async function relatedGames(db: Db, gameId: string, nowMs: number, limit = 8): Promise<GameCard[]> {
  const shared = sql<number>`count(*)`;
  const rows = await db
    .select({ game: games, shared })
    .from(gameTags)
    .innerJoin(games, eq(games.id, gameTags.gameId))
    .where(
      and(
        listable(),
        sql`${gameTags.gameId} != ${gameId}`,
        inArray(gameTags.tagId, db.select({ t: gameTags.tagId }).from(gameTags).where(eq(gameTags.gameId, gameId))),
      ),
    )
    .groupBy(games.id)
    .orderBy(desc(shared), desc(games.popularityScore))
    .limit(limit);
  return toCards(db, rows.map((r) => r.game), nowMs);
}

export const developerSummaryCols = {
  id: users.id,
  username: users.username,
  displayName: users.displayName,
  avatarUrl: users.avatarUrl,
};
