/**
 * Development seed: preset tags, 4 demo users and 10 sample games (2 upcoming) with media,
 * versions, reviews, library entries and 14 days of stats.
 * Every seeded row id starts with "seed_", so re-running replaces seed data only.
 *
 * Download links point at placeholder GitHub URLs; they are for browsing, not installing.
 */
import { createClient } from "@libsql/client";
import { like, or, sql } from "drizzle-orm";
import { PRESET_TAGS, slugify, wilsonLowerBound, type SysReq } from "@open-launcher/shared";
import { loadDbEnv } from "./env";
import { createDb } from "./index";
import * as s from "./schema";

const env = loadDbEnv();
const client = createClient({ url: env.url, authToken: env.authToken });
const db = createDb(client);

const DAY = 86_400_000;
const now = Date.now();
const img = (w: number, h: number, text: string, bg = "12151C", fg = "2EE6A8") =>
  `https://placehold.co/${w}x${h}/${bg}/${fg}/png?text=${encodeURIComponent(text)}&font=space-grotesk`;
const shot = (seed: string, i: number) => `https://picsum.photos/seed/${seed}-${i}/1280/720`;

const users = [
  { id: "seed_u_dev1", username: "nova-studio", displayName: "Nova Studio", bio: "Small team making fast games." },
  { id: "seed_u_dev2", username: "pixelforge", displayName: "PixelForge", bio: "Pixel art and retro vibes." },
  { id: "seed_u_p1", username: "player-one", displayName: "Player One", bio: "" },
  { id: "seed_u_p2", username: "speedrunner", displayName: "Speedrunner", bio: "Any% enjoyer." },
];

const sysReq: SysReq = {
  min: { os: "Windows 10 / Ubuntu 22.04 / macOS 12", cpu: "Dual core 2.0 GHz", ram: "4 GB", gpu: "Intel UHD 620", storage: "500 MB" },
  rec: { os: "Windows 11 / Ubuntu 24.04 / macOS 14", cpu: "Quad core 3.0 GHz", ram: "8 GB", gpu: "GTX 1060", storage: "1 GB" },
};

interface SeedGame {
  title: string;
  owner: string;
  short: string;
  genre: string;
  tags: string[];
  platforms: ("windows" | "linux" | "macos" | "android")[];
  releaseOffsetDays: number; // negative = released in the past
  rating: "everyone" | "teen" | "mature";
  reviews: [number, number]; // positive, total
  downloads: number;
  featured?: number;
}

const gamesData: SeedGame[] = [
  { title: "Starfall Drift", owner: "seed_u_dev1", short: "Arcade space racing through collapsing star systems.", genre: "Racing", tags: ["Racing", "Arcade", "3D", "Singleplayer", "Indie"], platforms: ["windows", "linux", "macos"], releaseOffsetDays: -40, rating: "everyone", reviews: [312, 340], downloads: 5400, featured: 1 },
  { title: "Hollow Lantern", owner: "seed_u_dev2", short: "A pixel-art horror platformer where light is your only weapon.", genre: "Horror", tags: ["Horror", "Platformer", "Pixel Art", "2D", "Story Rich"], platforms: ["windows", "linux"], releaseOffsetDays: -90, rating: "mature", reviews: [88, 101], downloads: 2100, featured: 2 },
  { title: "Cogwork Kingdoms", owner: "seed_u_dev1", short: "Build clockwork cities and defend them from rust storms.", genre: "Strategy", tags: ["Strategy", "Simulation", "Sandbox", "Singleplayer"], platforms: ["windows", "macos"], releaseOffsetDays: -15, rating: "everyone", reviews: [40, 52], downloads: 980, featured: 3 },
  { title: "Neon Rift", owner: "seed_u_dev2", short: "Twin-stick shooter with a synthwave soundtrack and co-op.", genre: "Shooter", tags: ["Shooter", "Action", "Co-op", "Multiplayer", "Retro"], platforms: ["windows", "linux", "macos"], releaseOffsetDays: -5, rating: "teen", reviews: [25, 28], downloads: 1500 },
  { title: "Tidebound", owner: "seed_u_dev1", short: "Sail an open ocean, chart islands and survive the deep.", genre: "Adventure", tags: ["Adventure", "Open World", "Survival", "3D"], platforms: ["windows", "linux"], releaseOffsetDays: -200, rating: "teen", reviews: [640, 700], downloads: 12000 },
  { title: "Block Bloom", owner: "seed_u_dev2", short: "A cosy puzzle game about growing gardens from falling blocks.", genre: "Puzzle", tags: ["Puzzle", "Casual", "2D", "Free"], platforms: ["windows", "linux", "macos", "android"], releaseOffsetDays: -60, rating: "everyone", reviews: [150, 160], downloads: 3300 },
  { title: "Ironclad Arena", owner: "seed_u_dev1", short: "Fast mech fighting with online ranked matches.", genre: "Action", tags: ["Fighting", "Multiplayer", "Action", "3D"], platforms: ["windows"], releaseOffsetDays: -25, rating: "teen", reviews: [30, 61], downloads: 800 },
  { title: "Moss & Marrow", owner: "seed_u_dev2", short: "Roguelike dungeon crawler with hand-drawn art.", genre: "RPG", tags: ["RPG", "Roguelike", "2D", "Singleplayer", "Indie"], platforms: ["windows", "linux", "macos"], releaseOffsetDays: -120, rating: "teen", reviews: [410, 455], downloads: 7700 },
  { title: "Skyline Couriers", owner: "seed_u_dev1", short: "Parkour delivery game across rooftop cities. Coming soon.", genre: "Platformer", tags: ["Platformer", "Open World", "3D", "Singleplayer"], platforms: ["windows", "linux", "macos"], releaseOffsetDays: 6, rating: "everyone", reviews: [0, 0], downloads: 0 },
  { title: "Echoes of Quartz", owner: "seed_u_dev2", short: "A story-driven RPG about a crystal world falling silent. Coming soon.", genre: "RPG", tags: ["RPG", "Story Rich", "Pixel Art", "Adventure"], platforms: ["windows", "macos"], releaseOffsetDays: 30, rating: "teen", reviews: [0, 0], downloads: 0 },
];

const markdown = (g: SeedGame) => `## About ${g.title}

${g.short}

### Features
- Hand-crafted levels and a soundtrack made for this game
- Controller and keyboard support
- Runs on ${g.platforms.join(", ")}

> This is sample data created by the Open Launcher seed script.`;

async function wipe() {
  const seed = "seed_%";
  // Children first; foreign keys may not be enforced over HTTP, so delete explicitly.
  await db.delete(s.gameStatsDaily).where(like(s.gameStatsDaily.gameId, seed));
  await db.delete(s.reviewVotes).where(like(s.reviewVotes.reviewId, seed));
  await db.delete(s.reviewReplies).where(like(s.reviewReplies.reviewId, seed));
  await db.delete(s.reviews).where(like(s.reviews.id, seed));
  await db.delete(s.libraryEntries).where(like(s.libraryEntries.gameId, seed));
  await db.delete(s.wishlists).where(like(s.wishlists.gameId, seed));
  await db.delete(s.followsGames).where(like(s.followsGames.gameId, seed));
  await db.delete(s.newsPosts).where(like(s.newsPosts.id, seed));
  // Rows real users may have created against demo games while trying the app.
  await db.delete(s.collectionGames).where(like(s.collectionGames.gameId, seed));
  await db.delete(s.profileShowcase).where(like(s.profileShowcase.gameId, seed));
  await db.delete(s.playSessions).where(like(s.playSessions.gameId, seed));
  await db.delete(s.remoteInstalls).where(like(s.remoteInstalls.gameId, seed));
  await db.delete(s.notifications).where(or(like(s.notifications.gameId, seed), like(s.notifications.actorId, seed)));
  await db.delete(s.gameTags).where(like(s.gameTags.gameId, seed));
  await db.delete(s.gameMedia).where(like(s.gameMedia.gameId, seed));
  await db.update(s.games).set({ currentVersionId: null }).where(like(s.games.id, seed));
  await db.delete(s.versionAssets).where(like(s.versionAssets.id, seed));
  await db.delete(s.gameVersions).where(like(s.gameVersions.id, seed));
  await db.delete(s.games).where(like(s.games.id, seed));
  await db.delete(s.followsDevelopers).where(or(like(s.followsDevelopers.followerId, seed), like(s.followsDevelopers.developerId, seed)));
  await db.delete(s.oauthAccounts).where(like(s.oauthAccounts.userId, seed));
  await db.delete(s.users).where(like(s.users.id, seed));
}

async function main() {
  if (process.argv.includes("--clear")) {
    console.log("Removing demo data from", env.url.replace(/\/\/.*@/, "//"));
    await wipe();
    const [{ n }] = (await db.select({ n: sql<number>`count(*)` }).from(s.games).where(like(s.games.id, "seed_%"))) as [{ n: number }];
    const [{ total }] = (await db.select({ total: sql<number>`count(*)` }).from(s.games)) as [{ total: number }];
    console.log(`Done. demo games left=${n}, games in store=${total}`);
    return;
  }
  console.log("Seeding", env.url.replace(/\/\/.*@/, "//"));
  await wipe();

  // Preset tags (stable ids, never deleted).
  await db
    .insert(s.tags)
    .values(PRESET_TAGS.map((name) => ({ id: `tag_${slugify(name)}`, slug: slugify(name), name, isPreset: true })))
    .onConflictDoNothing();

  await db.insert(s.users).values(
    users.map((u) => ({ ...u, avatarUrl: img(128, 128, u.displayName.slice(0, 2).toUpperCase(), "1A1E27") })),
  );

  for (const [i, g] of gamesData.entries()) {
    const slug = slugify(g.title);
    const id = `seed_g_${slug}`;
    const versionId = `seed_v_${slug}_1`;
    const releaseAt = new Date(now + g.releaseOffsetDays * DAY);
    const released = g.releaseOffsetDays <= 0;
    const [pos, total] = g.reviews;

    await db.insert(s.games).values({
      id,
      slug,
      ownerId: g.owner,
      title: g.title,
      shortDescription: g.short,
      descriptionMd: markdown(g),
      genre: g.genre,
      ageRating: g.rating,
      status: "published",
      releaseAt,
      publishedAt: new Date(Math.min(now, releaseAt.getTime()) - 10 * DAY),
      platformsWindows: g.platforms.includes("windows"),
      platformsLinux: g.platforms.includes("linux"),
      platformsMacos: g.platforms.includes("macos"),
      platformsAndroid: g.platforms.includes("android"),
      languages: ["English", "Hebrew"],
      sysReq,
      websiteUrl: "https://example.com",
      sourceUrl: i % 2 === 0 ? "https://github.com/example/sample-game" : null,
      trailerYoutubeId: i % 3 === 0 ? "aqz-KE-bpKQ" : null,
      featuredRank: g.featured ?? null,
      downloadCount: g.downloads,
      wishlistCount: released ? Math.round(g.downloads / 10) : 120 + i * 15,
      followerCount: Math.round(g.downloads / 20),
      viewCount: g.downloads * 4 + 300,
      reviewPositive: pos,
      reviewTotal: total,
      ratingScore: wilsonLowerBound(pos, total),
      totalPlaytimeMinutes: g.downloads * 37,
      popularityScore: released ? g.downloads / Math.max(1, -g.releaseOffsetDays) : 0,
      releaseNotifiedAt: released ? releaseAt : null,
    });

    const tagIds = g.tags.map((t) => `tag_${slugify(t)}`);
    await db.insert(s.gameTags).values(tagIds.map((tagId) => ({ gameId: id, tagId })));

    await db.insert(s.gameMedia).values([
      { id: `seed_m_${slug}_cover`, gameId: id, type: "cover", url: img(600, 900, g.title), width: 600, height: 900 },
      { id: `seed_m_${slug}_header`, gameId: id, type: "header", url: img(1920, 620, g.title, "0B0D12"), width: 1920, height: 620 },
      ...[0, 1, 2, 3].map((n) => ({
        id: `seed_m_${slug}_s${n}`,
        gameId: id,
        type: "screenshot" as const,
        url: shot(slug, n),
        width: 1280,
        height: 720,
        sortOrder: n,
      })),
    ]);

    const tag = "v1.0.0";
    await db.insert(s.gameVersions).values({
      id: versionId,
      gameId: id,
      version: "1.0.0",
      githubUrl: `https://github.com/open-launcher-samples/${slug}/releases/tag/${tag}`,
      githubOwner: "open-launcher-samples",
      githubRepo: slug,
      githubReleaseId: 1000 + i,
      githubTag: tag,
      patchNotesMd: "Initial release.",
      releaseAt,
      notifiedAt: released ? releaseAt : null,
    });
    const assetFor = {
      windows: { file: `${slug}-windows.zip`, archive: "zip", exe: `${slug}.exe` },
      linux: { file: `${slug}-linux.tar.gz`, archive: "tar.gz", exe: slug },
      macos: { file: `${slug}-macos.zip`, archive: "zip", exe: `${g.title}.app` },
      android: { file: `${slug}.apk`, archive: "apk", exe: null },
    } as const;
    await db.insert(s.versionAssets).values(
      g.platforms.map((os) => ({
        id: `seed_a_${slug}_${os}`,
        versionId,
        os,
        fileName: assetFor[os].file,
        sizeBytes: 50_000_000 + i * 3_000_000,
        downloadUrl: `https://github.com/open-launcher-samples/${slug}/releases/download/${tag}/${assetFor[os].file}`,
        sha256: null,
        archiveType: assetFor[os].archive,
        launchExecutable: assetFor[os].exe,
      })),
    );
    await db.update(s.games).set({ currentVersionId: versionId }).where(sql`${s.games.id} = ${id}`);

    if (released) {
      // A couple of written reviews from demo players (counts above stand in for the rest).
      await db.insert(s.libraryEntries).values([
        { userId: "seed_u_p1", gameId: id, playtimeMinutes: 60 + i * 45, lastPlayedAt: new Date(now - i * DAY) },
        { userId: "seed_u_p2", gameId: id, playtimeMinutes: 20 + i * 30, favorite: i % 2 === 0 },
      ]);
      await db.insert(s.reviews).values([
        { id: `seed_r_${slug}_1`, gameId: id, userId: "seed_u_p1", isPositive: true, body: `Really enjoying ${g.title}. Tight controls and great art.`, playtimeAtReview: 60 + i * 45, helpfulCount: 12 - i },
        { id: `seed_r_${slug}_2`, gameId: id, userId: "seed_u_p2", isPositive: i % 4 !== 3, body: i % 4 !== 3 ? "Solid game, worth trying." : "Not for me, the difficulty spikes too hard.", playtimeAtReview: 20 + i * 30 },
      ]);
      await db.insert(s.newsPosts).values({
        id: `seed_n_${slug}_1`,
        gameId: id,
        authorId: g.owner,
        title: `${g.title} is out now`,
        bodyMd: `Thanks for playing **${g.title}**! Tell us what you think in the reviews.`,
        createdAt: releaseAt,
      });
      await db.insert(s.gameStatsDaily).values(
        Array.from({ length: 14 }, (_, d) => ({
          gameId: id,
          day: new Date(now - d * DAY).toISOString().slice(0, 10),
          views: 40 + ((i * 7 + d * 13) % 60),
          downloads: 5 + ((i * 3 + d * 5) % 25),
          wishlists: (i + d) % 6,
          followers: (i * d) % 4,
          playtimeMinutes: 200 + ((i * 11 + d * 17) % 400),
          reviewsPositive: d % 3,
          reviewsNegative: d % 5 === 0 ? 1 : 0,
        })),
      );
    } else {
      await db.insert(s.wishlists).values({ userId: "seed_u_p1", gameId: id });
    }
  }

  await db.insert(s.followsDevelopers).values({ followerId: "seed_u_p1", developerId: "seed_u_dev1" });

  const [{ n }] = (await db.select({ n: sql<number>`count(*)` }).from(s.games)) as [{ n: number }];
  const fts = await client.execute("SELECT count(*) AS n FROM games_fts WHERE games_fts MATCH 'tags:Pixel*'");
  console.log(`Done. games=${n}, FTS check (tag "Pixel*") matches=${fts.rows[0]?.n}`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => client.close());
