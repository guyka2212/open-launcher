import { eq } from "@open-launcher/db/orm";
import { games, gameMedia, gameTags, gameVersions, reviews, tags, users, versionAssets, type Db } from "@open-launcher/db";
import { slugify, wilsonLowerBound, type Platform } from "@open-launcher/shared";

const DAY = 86_400_000;

export async function makeUser(db: Db, username: string) {
  const id = `u_${username}`;
  await db.insert(users).values({ id, username, displayName: username });
  return id;
}

export interface GameOpts {
  title: string;
  ownerId: string;
  status?: "draft" | "published" | "unlisted";
  hidden?: boolean;
  releaseInDays?: number; // negative = past
  tags?: string[];
  platforms?: Platform[];
  reviews?: [number, number];
  downloads?: number;
  popularity?: number;
  featured?: number;
  short?: string;
  versionReleaseInDays?: number;
}

export async function makeGame(db: Db, nowMs: number, o: GameOpts) {
  const slug = slugify(o.title);
  const id = `g_${slug}`;
  const platforms = o.platforms ?? ["windows", "linux"];
  const [pos, total] = o.reviews ?? [0, 0];
  await db.insert(games).values({
    id,
    slug,
    ownerId: o.ownerId,
    title: o.title,
    shortDescription: o.short ?? `${o.title} short description`,
    status: o.status ?? "published",
    isHidden: o.hidden ?? false,
    releaseAt: new Date(nowMs + (o.releaseInDays ?? -10) * DAY),
    publishedAt: new Date(nowMs - 20 * DAY),
    platformsWindows: platforms.includes("windows"),
    platformsLinux: platforms.includes("linux"),
    platformsMacos: platforms.includes("macos"),
    platformsAndroid: platforms.includes("android"),
    reviewPositive: pos,
    reviewTotal: total,
    ratingScore: wilsonLowerBound(pos, total),
    downloadCount: o.downloads ?? 0,
    popularityScore: o.popularity ?? 0,
    featuredRank: o.featured ?? null,
  });
  for (const name of o.tags ?? []) {
    const tagId = `tag_${slugify(name)}`;
    await db.insert(tags).values({ id: tagId, slug: slugify(name), name, isPreset: true }).onConflictDoNothing();
    await db.insert(gameTags).values({ gameId: id, tagId });
  }
  await db.insert(gameMedia).values([
    { id: `${id}_cover`, gameId: id, type: "cover", url: `https://img.test/${slug}/cover.png` },
    { id: `${id}_s1`, gameId: id, type: "screenshot", url: `https://img.test/${slug}/1.png` },
  ]);

  const versionId = `${id}_v1`;
  await db.insert(gameVersions).values({
    id: versionId,
    gameId: id,
    version: "1.0.0",
    githubUrl: `https://github.com/dev/${slug}/releases/tag/v1.0.0`,
    githubOwner: "dev",
    githubRepo: slug,
    githubReleaseId: Math.floor(Math.random() * 1e9),
    githubTag: "v1.0.0",
    patchNotesMd: "First",
    releaseAt: o.versionReleaseInDays !== undefined ? new Date(nowMs + o.versionReleaseInDays * DAY) : null,
  });
  await db.insert(versionAssets).values(
    platforms.map((os) => ({
      id: `${versionId}_${os}`,
      versionId,
      os,
      fileName: `${slug}-${os}.zip`,
      sizeBytes: 1000,
      downloadUrl: `https://github.com/dev/${slug}/releases/download/v1.0.0/${slug}-${os}.zip`,
      sha256: "a".repeat(64),
      archiveType: "zip" as const,
      launchExecutable: `${slug}.exe`,
    })),
  );
  await db.update(games).set({ currentVersionId: versionId }).where(eq(games.id, id));
  return { id, slug, versionId };
}


export async function makeReview(db: Db, p: { id: string; gameId: string; userId: string; positive: boolean; helpful?: number; createdAt?: Date }) {
  await db.insert(reviews).values({
    id: p.id,
    gameId: p.gameId,
    userId: p.userId,
    isPositive: p.positive,
    body: `review ${p.id}`,
    helpfulCount: p.helpful ?? 0,
    createdAt: p.createdAt,
  });
}
