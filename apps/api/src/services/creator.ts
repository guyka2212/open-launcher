import { and, asc, desc, eq, inArray, sql } from "@open-launcher/db/orm";
import {
  achievements,
  gameMedia,
  games,
  gameStatsDaily,
  gameTags,
  gameVersions,
  mediaBlobs,
  tags,
  versionAssets,
  type Db,
} from "@open-launcher/db";
import {
  LIMITS,
  detectAsset,
  newId,
  parseGithubReleaseUrl,
  parseSha256Digest,
  randomString,
  slugify,
  type CreatorGame,
  type CreatorGameSummary,
  type CreatorStats,
  type CreatorVersion,
  type DailyStat,
  type GameCreateInput,
  type GameUpdateInput,
  type InspectResult,
  type MediaItem,
  type Platform,
  type VersionCreateInput,
  type versionPatchBody,
} from "@open-launcher/shared";
import type { z } from "zod";
import type { AuthUser } from "../env";
import { ApiError, badRequest, forbidden, notFound } from "../lib/errors";
import type { GithubAuth, GithubReleases } from "../lib/github-releases";
import { platformsOf } from "./catalog";
import { utcDay } from "./stats";

type GameRow = typeof games.$inferSelect;

// ---------- access ----------

/** Loads a game the user may edit (owner, or any admin). */
export async function editableGame(db: Db, user: AuthUser, gameId: string): Promise<GameRow> {
  const [g] = await db.select().from(games).where(eq(games.id, gameId)).limit(1);
  if (!g) throw notFound("Game not found");
  if (g.ownerId !== user.id && user.role !== "admin") throw forbidden("This is not your game");
  return g;
}

// ---------- GitHub ----------

export async function inspectRelease(releases: GithubReleases, url: string, auth?: GithubAuth): Promise<InspectResult> {
  const parsed = parseGithubReleaseUrl(url);
  if (!parsed.ok) throw badRequest(parsed.error);
  const r = await releases.getRelease({ owner: parsed.owner, repo: parsed.repo, tag: parsed.tag, auth });
  if (r.draft) throw badRequest("That release is still a draft. Publish it on GitHub first.");
  return {
    owner: parsed.owner,
    repo: parsed.repo,
    tag: r.tag,
    releaseId: r.id,
    name: r.name,
    publishedAt: r.publishedAt,
    prerelease: r.prerelease,
    body: r.body,
    assets: r.assets.map((a) => {
      const d = detectAsset(a.name);
      return {
        fileName: a.name,
        sizeBytes: a.size,
        sha256: parseSha256Digest(a.digest),
        guessOs: d.os,
        archiveType: d.archiveType,
      };
    }),
  };
}

// ---------- tags ----------

async function setTags(db: Db, gameId: string, names: string[]) {
  const unique = [...new Map(names.map((n) => [slugify(n, 40), n.trim()])).entries()];
  if (unique.length > LIMITS.tagsMax) throw badRequest(`At most ${LIMITS.tagsMax} tags`);
  const slugs = unique.map(([s]) => s);
  const existing = slugs.length ? await db.select().from(tags).where(inArray(tags.slug, slugs)) : [];
  const bySlug = new Map(existing.map((t) => [t.slug, t]));
  const missing = unique.filter(([s]) => !bySlug.has(s));
  const customCount = missing.length + existing.filter((t) => !t.isPreset).length;
  if (customCount > LIMITS.customTagsMax) {
    throw badRequest(`At most ${LIMITS.customTagsMax} custom tags (tags that are not in the preset list)`);
  }
  for (const [slug, name] of missing) {
    const id = newId();
    await db.insert(tags).values({ id, slug, name, isPreset: false }).onConflictDoNothing();
    const [t] = await db.select().from(tags).where(eq(tags.slug, slug)).limit(1);
    if (t) bySlug.set(slug, t);
  }
  await db.delete(gameTags).where(eq(gameTags.gameId, gameId));
  const ids = slugs.map((s) => bySlug.get(s)?.id).filter((x): x is string => !!x);
  if (ids.length) await db.insert(gameTags).values(ids.map((tagId) => ({ gameId, tagId })));
}

// ---------- games ----------

async function uniqueSlug(db: Db, title: string): Promise<string> {
  const base = slugify(title, 70);
  for (let i = 0; i < 5; i++) {
    const slug = i === 0 ? base : `${base}-${randomString(4)}`;
    const [hit] = await db.select({ id: games.id }).from(games).where(eq(games.slug, slug)).limit(1);
    if (!hit) return slug;
  }
  return `${base}-${randomString(8)}`;
}

function fieldValues(input: GameUpdateInput) {
  const v: Partial<typeof games.$inferInsert> = {};
  if (input.title !== undefined) v.title = input.title;
  if (input.shortDescription !== undefined) v.shortDescription = input.shortDescription;
  if (input.descriptionMd !== undefined) v.descriptionMd = input.descriptionMd;
  if (input.genre !== undefined) v.genre = input.genre;
  if (input.ageRating !== undefined) v.ageRating = input.ageRating;
  if (input.languages !== undefined) v.languages = input.languages;
  if (input.sysReq !== undefined) v.sysReq = input.sysReq;
  if (input.websiteUrl !== undefined) v.websiteUrl = input.websiteUrl;
  if (input.discordUrl !== undefined) v.discordUrl = input.discordUrl;
  if (input.sourceUrl !== undefined) v.sourceUrl = input.sourceUrl;
  if (input.trailerUrl !== undefined) v.trailerYoutubeId = input.trailerUrl;
  if (input.releaseAt !== undefined) v.releaseAt = input.releaseAt;
  if (input.cloudSavePath !== undefined) v.cloudSavePath = input.cloudSavePath;
  return v;
}

export async function createGame(db: Db, user: AuthUser, input: GameCreateInput, nowMs: number) {
  const id = newId(nowMs);
  await db.insert(games).values({
    id,
    slug: await uniqueSlug(db, input.title),
    ownerId: user.id,
    status: "draft",
    ...fieldValues(input),
    title: input.title,
  });
  if (input.tags) await setTags(db, id, input.tags);
  return creatorGame(db, id);
}

export async function updateGame(db: Db, user: AuthUser, gameId: string, input: GameUpdateInput, nowMs: number) {
  const g = await editableGame(db, user, gameId);
  const values = fieldValues(input);
  // A published game keeps its release date in the past; moving it to the future would re-lock downloads.
  if (values.releaseAt && g.status !== "draft" && g.releaseAt && g.releaseAt.getTime() <= nowMs && values.releaseAt.getTime() > nowMs) {
    throw badRequest("This game is already released; its release date can't move into the future");
  }
  await db.update(games).set({ ...values, updatedAt: new Date(nowMs) }).where(eq(games.id, g.id));
  if (input.tags) await setTags(db, g.id, input.tags);
  return creatorGame(db, g.id);
}

export async function deleteGame(db: Db, user: AuthUser, gameId: string) {
  const g = await editableGame(db, user, gameId);
  const keys = await db
    .select({ key: gameMedia.storageKey })
    .from(gameMedia)
    .where(eq(gameMedia.gameId, g.id));
  await db.delete(games).where(eq(games.id, g.id));
  const blobKeys = keys.map((k) => k.key).filter((k): k is string => !!k);
  if (blobKeys.length) await db.delete(mediaBlobs).where(inArray(mediaBlobs.key, blobKeys));
}

export function publishIssues(g: GameRow, media: { type: string }[]): string[] {
  const issues: string[] = [];
  if (!g.title.trim()) issues.push("Add a title");
  if (!g.shortDescription.trim()) issues.push("Add a short description");
  if (!media.some((m) => m.type === "cover")) issues.push("Upload a cover image");
  if (!media.some((m) => m.type === "header")) issues.push("Upload a header image");
  const shots = media.filter((m) => m.type === "screenshot").length;
  if (shots < LIMITS.screenshotsMin) issues.push(`Upload at least ${LIMITS.screenshotsMin} screenshots (${shots} so far)`);
  if (!g.currentVersionId) issues.push("Add a version from a GitHub release");
  return issues;
}

export async function setStatus(
  db: Db,
  user: AuthUser,
  gameId: string,
  action: "publish" | "unlist" | "unpublish",
  nowMs: number,
) {
  const g = await editableGame(db, user, gameId);
  if (action === "unpublish") {
    await db.update(games).set({ status: "draft", updatedAt: new Date(nowMs) }).where(eq(games.id, g.id));
    return creatorGame(db, g.id);
  }
  const media = await db.select({ type: gameMedia.type }).from(gameMedia).where(eq(gameMedia.gameId, g.id));
  const issues = publishIssues(g, media);
  if (issues.length) throw new ApiError(422, "not_ready", "The game is not ready to publish yet", issues);
  await db
    .update(games)
    .set({
      status: action === "publish" ? "published" : "unlisted",
      publishedAt: g.publishedAt ?? new Date(nowMs),
      releaseAt: g.releaseAt ?? new Date(nowMs),
      updatedAt: new Date(nowMs),
    })
    .where(eq(games.id, g.id));
  return creatorGame(db, g.id);
}

// ---------- read models ----------

const ms = (d: Date | null) => (d ? d.getTime() : null);

function summaryOf(g: GameRow, coverUrl: string | null): CreatorGameSummary {
  return {
    id: g.id,
    slug: g.slug,
    title: g.title,
    status: g.status,
    isHidden: g.isHidden,
    coverUrl,
    releaseAt: ms(g.releaseAt),
    publishedAt: ms(g.publishedAt),
    updatedAt: g.updatedAt.getTime(),
    downloadCount: g.downloadCount,
    wishlistCount: g.wishlistCount,
    followerCount: g.followerCount,
    reviewPositive: g.reviewPositive,
    reviewTotal: g.reviewTotal,
    totalPlaytimeMinutes: g.totalPlaytimeMinutes,
  };
}

export async function listCreatorGames(db: Db, ownerId: string): Promise<CreatorGameSummary[]> {
  const rows = await db.select().from(games).where(eq(games.ownerId, ownerId)).orderBy(desc(games.updatedAt));
  if (!rows.length) return [];
  const covers = await db
    .select({ gameId: gameMedia.gameId, url: gameMedia.url })
    .from(gameMedia)
    .where(and(inArray(gameMedia.gameId, rows.map((r) => r.id)), eq(gameMedia.type, "cover")));
  const coverBy = new Map(covers.map((c) => [c.gameId, c.url]));
  return rows.map((g) => summaryOf(g, coverBy.get(g.id) ?? null));
}

export async function creatorGame(db: Db, gameId: string): Promise<CreatorGame> {
  const [g] = await db.select().from(games).where(eq(games.id, gameId)).limit(1);
  if (!g) throw notFound("Game not found");
  const [media, tagRows, versions, achRows] = await Promise.all([
    db
      .select({ id: gameMedia.id, type: gameMedia.type, url: gameMedia.url, width: gameMedia.width, height: gameMedia.height })
      .from(gameMedia)
      .where(eq(gameMedia.gameId, g.id))
      .orderBy(asc(gameMedia.type), asc(gameMedia.sortOrder)),
    db
      .select({ name: tags.name })
      .from(gameTags)
      .innerJoin(tags, eq(tags.id, gameTags.tagId))
      .where(eq(gameTags.gameId, g.id))
      .orderBy(asc(tags.name)),
    listCreatorVersions(db, g),
    db
      .select()
      .from(achievements)
      .where(eq(achievements.gameId, g.id))
      .orderBy(asc(achievements.sortOrder)),
  ]);
  const cover = media.find((m) => m.type === "cover")?.url ?? null;
  return {
    ...summaryOf(g, cover),
    shortDescription: g.shortDescription,
    descriptionMd: g.descriptionMd,
    genre: g.genre,
    ageRating: g.ageRating,
    platforms: platformsOf(g),
    languages: g.languages,
    sysReq: g.sysReq ?? null,
    websiteUrl: g.websiteUrl,
    discordUrl: g.discordUrl,
    sourceUrl: g.sourceUrl,
    trailerYoutubeId: g.trailerYoutubeId,
    cloudSavePath: g.cloudSavePath,
    hiddenReason: g.hiddenReason,
    tags: tagRows.map((t) => t.name),
    media: media as MediaItem[],
    versions,
    achievements: achRows.map((a) => ({ apiName: a.apiName, name: a.name, description: a.description, hidden: a.hidden, unlockCount: a.unlockCount })),
    publishIssues: publishIssues(g, media),
  };
}

async function listCreatorVersions(db: Db, g: GameRow): Promise<CreatorVersion[]> {
  const rows = await db
    .select()
    .from(gameVersions)
    .where(eq(gameVersions.gameId, g.id))
    .orderBy(desc(gameVersions.createdAt));
  if (!rows.length) return [];
  const assets = await db
    .select()
    .from(versionAssets)
    .where(inArray(versionAssets.versionId, rows.map((r) => r.id)));
  return rows.map((v) => ({
    id: v.id,
    version: v.version,
    githubUrl: v.githubUrl,
    githubTag: v.githubTag,
    patchNotesMd: v.patchNotesMd,
    createdAt: v.createdAt.getTime(),
    isCurrent: v.id === g.currentVersionId,
    assets: assets
      .filter((a) => a.versionId === v.id)
      .map((a) => ({
        os: a.os,
        fileName: a.fileName,
        sizeBytes: a.sizeBytes,
        sha256: a.sha256,
        archiveType: a.archiveType,
        launchExecutable: a.launchExecutable,
      })),
  }));
}

// ---------- versions ----------

async function syncPlatforms(db: Db, gameId: string, versionId: string | null) {
  const oses: Platform[] = versionId
    ? (await db.select({ os: versionAssets.os }).from(versionAssets).where(eq(versionAssets.versionId, versionId))).map((r) => r.os)
    : [];
  await db
    .update(games)
    .set({
      currentVersionId: versionId,
      platformsWindows: oses.includes("windows"),
      platformsLinux: oses.includes("linux"),
      platformsMacos: oses.includes("macos"),
      platformsAndroid: oses.includes("android"),
    })
    .where(eq(games.id, gameId));
}

export async function addVersion(
  db: Db,
  releases: GithubReleases,
  user: AuthUser,
  gameId: string,
  input: VersionCreateInput,
  nowMs: number,
  auth?: GithubAuth,
) {
  const g = await editableGame(db, user, gameId);
  const parsed = parseGithubReleaseUrl(input.url);
  if (!parsed.ok) throw badRequest(parsed.error);
  const r = await releases.getRelease({ owner: parsed.owner, repo: parsed.repo, tag: parsed.tag, auth });
  if (r.draft) throw badRequest("That release is still a draft. Publish it on GitHub first.");

  const [dupe] = await db
    .select({ id: gameVersions.id })
    .from(gameVersions)
    .where(and(eq(gameVersions.gameId, g.id), eq(gameVersions.githubReleaseId, r.id)))
    .limit(1);
  if (dupe) throw new ApiError(409, "duplicate_version", "This release was already added to the game");

  const rows = input.assets.map((pick) => {
    const asset = r.assets.find((a) => a.name === pick.fileName);
    if (!asset) throw badRequest(`"${pick.fileName}" is not a file in that release`);
    const d = detectAsset(asset.name);
    return {
      id: newId(nowMs),
      os: pick.os,
      fileName: asset.name,
      sizeBytes: asset.size,
      downloadUrl: asset.downloadUrl,
      sha256: parseSha256Digest(asset.digest),
      archiveType: d.archiveType,
      launchExecutable: pick.launchExecutable ?? null,
    };
  });
  for (const a of rows) {
    if ((a.archiveType === "zip" || a.archiveType === "tar.gz") && !a.launchExecutable) {
      throw badRequest(`Tell us which file starts the game inside ${a.fileName}`);
    }
  }

  const versionId = newId(nowMs);
  await db.insert(gameVersions).values({
    id: versionId,
    gameId: g.id,
    version: r.tag.replace(/^v(?=\d)/i, ""),
    githubUrl: input.url,
    githubOwner: parsed.owner,
    githubRepo: parsed.repo,
    githubReleaseId: r.id,
    githubTag: r.tag,
    patchNotesMd: input.patchNotesMd,
    createdAt: new Date(nowMs),
  });
  await db.insert(versionAssets).values(rows.map((a) => ({ ...a, versionId })));
  await syncPlatforms(db, g.id, versionId);
  await db.update(games).set({ updatedAt: new Date(nowMs) }).where(eq(games.id, g.id));
  return { versionId, game: await creatorGame(db, g.id), isUpdate: g.currentVersionId !== null };
}

export async function patchVersion(
  db: Db,
  user: AuthUser,
  gameId: string,
  versionId: string,
  input: z.infer<typeof versionPatchBody>,
) {
  const g = await editableGame(db, user, gameId);
  const [v] = await db
    .select()
    .from(gameVersions)
    .where(and(eq(gameVersions.id, versionId), eq(gameVersions.gameId, g.id)))
    .limit(1);
  if (!v) throw notFound("Version not found");
  if (input.patchNotesMd !== undefined) {
    await db.update(gameVersions).set({ patchNotesMd: input.patchNotesMd }).where(eq(gameVersions.id, v.id));
  }
  for (const a of input.assets ?? []) {
    await db
      .update(versionAssets)
      .set({ launchExecutable: a.launchExecutable ?? null })
      .where(and(eq(versionAssets.versionId, v.id), eq(versionAssets.os, a.os)));
  }
  return creatorGame(db, g.id);
}

export async function deleteVersion(db: Db, user: AuthUser, gameId: string, versionId: string) {
  const g = await editableGame(db, user, gameId);
  const all = await db
    .select({ id: gameVersions.id })
    .from(gameVersions)
    .where(eq(gameVersions.gameId, g.id))
    .orderBy(desc(gameVersions.createdAt));
  if (!all.some((v) => v.id === versionId)) throw notFound("Version not found");
  if (all.length === 1 && g.status !== "draft") {
    throw badRequest("A published game needs at least one version. Unpublish it first, or add another version.");
  }
  await db.delete(gameVersions).where(eq(gameVersions.id, versionId));
  if (g.currentVersionId === versionId || g.currentVersionId === null) {
    const next = all.find((v) => v.id !== versionId)?.id ?? null;
    await syncPlatforms(db, g.id, next);
  }
  return creatorGame(db, g.id);
}

// ---------- media ----------

const SIGNATURES: [string, (b: Uint8Array) => boolean][] = [
  ["image/png", (b) => b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47],
  ["image/jpeg", (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff],
  ["image/gif", (b) => b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46],
  [
    "image/webp",
    (b) => b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50,
  ],
];

/** Detects the real image type from the file's first bytes (never trusts the client's label). */
export function sniffImageType(bytes: Uint8Array): string | null {
  return SIGNATURES.find(([, test]) => test(bytes))?.[0] ?? null;
}

export async function storeBlob(db: Db, ownerId: string, bytes: Uint8Array, contentType: string, nowMs: number) {
  const key = `${newId(nowMs)}${randomString(8)}`;
  await db.insert(mediaBlobs).values({
    key,
    ownerId,
    contentType,
    sizeBytes: bytes.byteLength,
    data: Buffer.from(bytes),
  });
  return key;
}

export async function addMedia(
  db: Db,
  user: AuthUser,
  gameId: string,
  p: { type: "cover" | "header" | "screenshot"; bytes: Uint8Array; width: number | null; height: number | null; publicApiUrl: string },
  nowMs: number,
) {
  const g = await editableGame(db, user, gameId);
  const contentType = sniffImageType(p.bytes);
  if (!contentType) throw badRequest("Upload a PNG, JPEG, WebP or GIF image");

  let sortOrder = 0;
  if (p.type === "screenshot") {
    const [row] = await db
      .select({ n: sql<number>`count(*)`, max: sql<number | null>`max(${gameMedia.sortOrder})` })
      .from(gameMedia)
      .where(and(eq(gameMedia.gameId, g.id), eq(gameMedia.type, "screenshot")));
    if (Number(row?.n ?? 0) >= LIMITS.screenshotsMax) throw badRequest(`At most ${LIMITS.screenshotsMax} screenshots`);
    sortOrder = Number(row?.max ?? -1) + 1;
  }

  const key = await storeBlob(db, user.id, p.bytes, contentType, nowMs);
  if (p.type !== "screenshot") {
    // Cover and header are single images: replace the old one.
    const old = await db
      .select({ id: gameMedia.id, key: gameMedia.storageKey })
      .from(gameMedia)
      .where(and(eq(gameMedia.gameId, g.id), eq(gameMedia.type, p.type)));
    if (old.length) {
      await db.delete(gameMedia).where(inArray(gameMedia.id, old.map((o) => o.id)));
      const keys = old.map((o) => o.key).filter((k): k is string => !!k);
      if (keys.length) await db.delete(mediaBlobs).where(inArray(mediaBlobs.key, keys));
    }
  }
  const id = newId(nowMs);
  await db.insert(gameMedia).values({
    id,
    gameId: g.id,
    type: p.type,
    url: `${p.publicApiUrl.replace(/\/$/, "")}/v1/media/${key}`,
    storageKey: key,
    width: p.width,
    height: p.height,
    sortOrder,
  });
  await db.update(games).set({ updatedAt: new Date(nowMs) }).where(eq(games.id, g.id));
  return creatorGame(db, g.id);
}

export async function deleteMedia(db: Db, user: AuthUser, gameId: string, mediaId: string) {
  const g = await editableGame(db, user, gameId);
  const [m] = await db
    .select()
    .from(gameMedia)
    .where(and(eq(gameMedia.id, mediaId), eq(gameMedia.gameId, g.id)))
    .limit(1);
  if (!m) throw notFound("Image not found");
  if (g.status !== "draft") {
    const media = await db.select({ id: gameMedia.id, type: gameMedia.type }).from(gameMedia).where(eq(gameMedia.gameId, g.id));
    const after = media.filter((x) => x.id !== m.id);
    if (publishIssues(g, after).length > publishIssues(g, media).length) {
      throw badRequest("A published game needs this image. Upload a replacement first.");
    }
  }
  await db.delete(gameMedia).where(eq(gameMedia.id, m.id));
  if (m.storageKey) await db.delete(mediaBlobs).where(eq(mediaBlobs.key, m.storageKey));
  return creatorGame(db, g.id);
}

export async function reorderScreenshots(db: Db, user: AuthUser, gameId: string, ids: string[]) {
  const g = await editableGame(db, user, gameId);
  const shots = await db
    .select({ id: gameMedia.id })
    .from(gameMedia)
    .where(and(eq(gameMedia.gameId, g.id), eq(gameMedia.type, "screenshot")));
  const have = new Set(shots.map((s) => s.id));
  if (ids.length !== have.size || !ids.every((id) => have.has(id))) {
    throw badRequest("Send every screenshot id exactly once");
  }
  for (const [i, id] of ids.entries()) {
    await db.update(gameMedia).set({ sortOrder: i }).where(eq(gameMedia.id, id));
  }
  return creatorGame(db, g.id);
}

// ---------- stats ----------

export async function creatorStats(db: Db, gameId: string, days: number, nowMs: number): Promise<CreatorStats> {
  const from = utcDay(nowMs - (days - 1) * 86_400_000);
  const rows = await db
    .select()
    .from(gameStatsDaily)
    .where(and(eq(gameStatsDaily.gameId, gameId), sql`${gameStatsDaily.day} >= ${from}`))
    .orderBy(asc(gameStatsDaily.day));
  const byDay = new Map(rows.map((r) => [r.day, r]));
  const out: DailyStat[] = [];
  for (let i = days - 1; i >= 0; i--) {
    const day = utcDay(nowMs - i * 86_400_000);
    const r = byDay.get(day);
    out.push({
      day,
      views: r?.views ?? 0,
      downloads: r?.downloads ?? 0,
      wishlists: r?.wishlists ?? 0,
      followers: r?.followers ?? 0,
      playtimeMinutes: r?.playtimeMinutes ?? 0,
      reviewsPositive: r?.reviewsPositive ?? 0,
      reviewsNegative: r?.reviewsNegative ?? 0,
    });
  }
  const totals = out.reduce(
    (acc, d) => {
      for (const k of Object.keys(acc) as (keyof typeof acc)[]) acc[k] += d[k];
      return acc;
    },
    { views: 0, downloads: 0, wishlists: 0, followers: 0, playtimeMinutes: 0, reviewsPositive: 0, reviewsNegative: 0 },
  );
  return { days: out, totals };
}
