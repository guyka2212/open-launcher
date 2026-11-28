import { alias, and, asc, desc, eq, or, sql } from "@open-launcher/db/orm";
import {
  followsGames,
  gameMedia,
  games,
  gameTags,
  gameVersions,
  libraryEntries,
  newsPosts,
  reviewReplies,
  reviews,
  tags,
  users,
  versionAssets,
  wishlists,
  type Db,
} from "@open-launcher/db";
import {
  PLATFORMS,
  type DownloadInfo,
  type GameDetail,
  type NewsView,
  type Page,
  type Platform,
  type ReviewView,
  type VersionView,
  type reviewListQuery,
} from "@open-launcher/shared";
import type { z } from "zod";

import { ApiError, notFound } from "../lib/errors";
import { developerSummaryCols, gameIsUpcoming, reachable, toCards } from "./catalog";
import { bumpDailyStat, firstToday } from "./stats";

/** Looks up a game by id or slug that the public may open. */
export async function findReachableGame(db: Db, idOrSlug: string) {
  const [g] = await db
    .select()
    .from(games)
    .where(and(reachable(), or(eq(games.id, idOrSlug), eq(games.slug, idOrSlug))))
    .limit(1);
  return g ?? null;
}

export async function gameDetail(
  db: Db,
  idOrSlug: string,
  nowMs: number,
  viewerId: string | null,
): Promise<GameDetail> {
  const g = await findReachableGame(db, idOrSlug);
  if (!g) throw notFound("Game not found");

  const [[card], media, tagRows, [dev], builds, viewer] = await Promise.all([
    toCards(db, [g], nowMs),
    db
      .select({ id: gameMedia.id, type: gameMedia.type, url: gameMedia.url, width: gameMedia.width, height: gameMedia.height })
      .from(gameMedia)
      .where(eq(gameMedia.gameId, g.id))
      .orderBy(asc(gameMedia.type), asc(gameMedia.sortOrder)),
    db
      .select({ slug: tags.slug, name: tags.name })
      .from(gameTags)
      .innerJoin(tags, eq(tags.id, gameTags.tagId))
      .where(eq(gameTags.gameId, g.id))
      .orderBy(desc(tags.isPreset), asc(tags.name)),
    db.select(developerSummaryCols).from(users).where(eq(users.id, g.ownerId)).limit(1),
    g.currentVersionId
      ? db
          .select({
            id: gameVersions.id,
            version: gameVersions.version,
            createdAt: gameVersions.createdAt,
            os: versionAssets.os,
            sizeBytes: versionAssets.sizeBytes,
          })
          .from(gameVersions)
          .innerJoin(versionAssets, eq(versionAssets.versionId, gameVersions.id))
          .where(eq(gameVersions.id, g.currentVersionId))
      : Promise.resolve([]),
    viewerId ? viewerState(db, g.id, g.ownerId, viewerId) : Promise.resolve(undefined),
  ]);
  if (!dev) throw notFound("Game not found");

  const v = builds[0];
  return {
    ...card!,
    descriptionMd: g.descriptionMd,
    genre: g.genre,
    ageRating: g.ageRating,
    status: g.status,
    languages: g.languages,
    sysReq: g.sysReq ?? null,
    links: { website: g.websiteUrl, discord: g.discordUrl, source: g.sourceUrl },
    trailerYoutubeId: g.trailerYoutubeId,
    media,
    tagsDetailed: tagRows,
    developer: dev,
    followerCount: g.followerCount,
    currentVersion: v
      ? {
          id: v.id,
          version: v.version,
          createdAt: v.createdAt.getTime(),
          builds: builds
            .map((b) => ({ os: b.os, sizeBytes: b.sizeBytes }))
            .sort((a, b) => PLATFORMS.indexOf(a.os) - PLATFORMS.indexOf(b.os)),
        }
      : null,
    viewer,
  };
}

async function viewerState(db: Db, gameId: string, ownerId: string, userId: string) {
  const one = sql`1`;
  const [lib, wish, follow] = await Promise.all([
    db.select({ one }).from(libraryEntries).where(and(eq(libraryEntries.userId, userId), eq(libraryEntries.gameId, gameId))).limit(1),
    db.select({ one }).from(wishlists).where(and(eq(wishlists.userId, userId), eq(wishlists.gameId, gameId))).limit(1),
    db.select({ one }).from(followsGames).where(and(eq(followsGames.userId, userId), eq(followsGames.gameId, gameId))).limit(1),
  ]);
  return { inLibrary: lib.length > 0, wishlisted: wish.length > 0, following: follow.length > 0, isOwner: ownerId === userId };
}

export async function listReviews(
  db: Db,
  gameId: string,
  q: z.output<typeof reviewListQuery>,
): Promise<Page<ReviewView>> {
  const author = alias(users, "author");
  const replier = alias(users, "replier");
  const conds = [eq(reviews.gameId, gameId), eq(reviews.isHidden, false)];
  if (q.filter === "positive") conds.push(eq(reviews.isPositive, true));
  if (q.filter === "negative") conds.push(eq(reviews.isPositive, false));
  const offset = q.cursor ? Number(q.cursor) : 0;

  const rows = await db
    .select({
      r: reviews,
      a: { id: author.id, username: author.username, displayName: author.displayName, avatarUrl: author.avatarUrl },
      reply: reviewReplies,
      ra: { id: replier.id, username: replier.username, displayName: replier.displayName, avatarUrl: replier.avatarUrl },
    })
    .from(reviews)
    .innerJoin(author, eq(author.id, reviews.userId))
    .leftJoin(reviewReplies, eq(reviewReplies.reviewId, reviews.id))
    .leftJoin(replier, eq(replier.id, reviewReplies.authorId))
    .where(and(...conds))
    .orderBy(...(q.sort === "helpful" ? [desc(reviews.helpfulCount), desc(reviews.createdAt)] : [desc(reviews.createdAt)]))
    .limit(q.limit + 1)
    .offset(offset);

  const items = rows.slice(0, q.limit).map(({ r, a, reply, ra }) => ({
    id: r.id,
    isPositive: r.isPositive,
    body: r.body,
    playtimeAtReview: r.playtimeAtReview,
    helpfulCount: r.helpfulCount,
    unhelpfulCount: r.unhelpfulCount,
    createdAt: r.createdAt.getTime(),
    updatedAt: r.updatedAt.getTime(),
    author: a,
    reply: reply && ra?.id ? { body: reply.body, createdAt: reply.createdAt.getTime(), author: ra as ReviewView["author"] } : null,
  }));
  return { items, nextCursor: rows.length > q.limit ? String(offset + q.limit) : null };
}

export async function listNews(db: Db, gameId: string, cursor: string | undefined, limit: number): Promise<Page<NewsView>> {
  const offset = cursor ? Number(cursor) : 0;
  const rows = await db
    .select({ n: newsPosts, a: developerSummaryCols })
    .from(newsPosts)
    .innerJoin(users, eq(users.id, newsPosts.authorId))
    .where(and(eq(newsPosts.gameId, gameId), eq(newsPosts.isHidden, false)))
    .orderBy(desc(newsPosts.createdAt))
    .limit(limit + 1)
    .offset(offset);
  return {
    items: rows.slice(0, limit).map(({ n, a }) => ({
      id: n.id,
      title: n.title,
      bodyMd: n.bodyMd,
      createdAt: n.createdAt.getTime(),
      author: a,
    })),
    nextCursor: rows.length > limit ? String(offset + limit) : null,
  };
}

export async function listVersions(db: Db, gameId: string, nowMs: number): Promise<VersionView[]> {
  const rows = await db
    .select({ v: gameVersions, os: versionAssets.os })
    .from(gameVersions)
    .leftJoin(versionAssets, eq(versionAssets.versionId, gameVersions.id))
    .where(eq(gameVersions.gameId, gameId))
    .orderBy(desc(gameVersions.createdAt));
  const map = new Map<string, VersionView>();
  for (const { v, os } of rows) {
    // Versions scheduled for later stay hidden until their release time.
    if (v.releaseAt && v.releaseAt.getTime() > nowMs) continue;
    const item =
      map.get(v.id) ??
      { id: v.id, version: v.version, patchNotesMd: v.patchNotesMd, createdAt: v.createdAt.getTime(), platforms: [] as Platform[] };
    if (os) item.platforms.push(os);
    map.set(v.id, item);
  }
  return [...map.values()];
}

/**
 * The only place a download URL leaves the server.
 * Locked until the game's release time; adds the game to the user's library.
 */
export async function requestDownload(
  db: Db,
  p: { idOrSlug: string; os: Platform; userId: string; nowMs: number },
): Promise<DownloadInfo> {
  const g = await findReachableGame(db, p.idOrSlug);
  if (!g) throw notFound("Game not found");
  if (gameIsUpcoming(g, p.nowMs)) {
    throw new ApiError(403, "not_released", "This game is not released yet", { releaseAt: g.releaseAt!.getTime() });
  }
  if (!g.currentVersionId) throw new ApiError(404, "no_build", "This game has no downloadable build yet");

  const [row] = await db
    .select({ v: gameVersions, a: versionAssets })
    .from(versionAssets)
    .innerJoin(gameVersions, eq(gameVersions.id, versionAssets.versionId))
    .where(and(eq(versionAssets.versionId, g.currentVersionId), eq(versionAssets.os, p.os)))
    .limit(1);
  if (!row) throw new ApiError(404, "no_build_for_os", `There is no ${p.os} build of this game`);

  await db
    .insert(libraryEntries)
    .values({ userId: p.userId, gameId: g.id, addedAt: new Date(p.nowMs) })
    .onConflictDoNothing();

  if (await firstToday(db, `dl:${g.id}:${p.userId}`, p.nowMs)) {
    await db.update(games).set({ downloadCount: sql`${games.downloadCount} + 1` }).where(eq(games.id, g.id));
    await bumpDailyStat(db, g.id, "downloads", p.nowMs);
  }

  return {
    gameId: g.id,
    versionId: row.v.id,
    version: row.v.version,
    os: row.a.os,
    fileName: row.a.fileName,
    sizeBytes: row.a.sizeBytes,
    url: row.a.downloadUrl,
    sha256: row.a.sha256,
    archiveType: row.a.archiveType,
    launchExecutable: row.a.launchExecutable,
  };
}

export async function recordView(db: Db, gameId: string, viewerKey: string, nowMs: number) {
  if (!(await firstToday(db, `view:${gameId}:${viewerKey}`, nowMs))) return false;
  await db.update(games).set({ viewCount: sql`${games.viewCount} + 1` }).where(eq(games.id, gameId));
  await bumpDailyStat(db, gameId, "views", nowMs);
  return true;
}
