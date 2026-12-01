import {
  index,
  integer,
  primaryKey,
  real,
  sqliteTable,
  text,
  uniqueIndex,
  type AnySQLiteColumn,
} from "drizzle-orm/sqlite-core";
import { sql } from "drizzle-orm";
import {
  AGE_RATINGS,
  ARCHIVE_TYPES,
  GAME_STATUSES,
  MEDIA_TYPES,
  PLATFORMS,
  type SysReq,
} from "@open-launcher/shared";
import { bool, createdAt, ts } from "./_helpers";
import { users } from "./users";

export const games = sqliteTable(
  "games",
  {
    id: text("id").primaryKey(),
    slug: text("slug").notNull(),
    ownerId: text("owner_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    shortDescription: text("short_description").notNull().default(""),
    descriptionMd: text("description_md").notNull().default(""),
    genre: text("genre"),
    ageRating: text("age_rating", { enum: AGE_RATINGS }).notNull().default("everyone"),
    status: text("status", { enum: GAME_STATUSES }).notNull().default("draft"),
    /** null = release immediately when published. */
    releaseAt: ts("release_at"),
    publishedAt: ts("published_at"),
    platformsWindows: bool("platforms_windows").notNull().default(false),
    platformsLinux: bool("platforms_linux").notNull().default(false),
    platformsMacos: bool("platforms_macos").notNull().default(false),
    platformsAndroid: bool("platforms_android").notNull().default(false),
    languages: text("languages", { mode: "json" }).$type<string[]>().notNull().default(sql`'[]'`),
    sysReq: text("sys_req", { mode: "json" }).$type<SysReq>(),
    websiteUrl: text("website_url"),
    discordUrl: text("discord_url"),
    sourceUrl: text("source_url"),
    trailerYoutubeId: text("trailer_youtube_id"),
    /**
     * Where the game keeps its saves, for cloud sync. Starts with {documents}, {appdata},
     * {localappdata}, {home} or {install}; null = no cloud saves.
     */
    cloudSavePath: text("cloud_save_path"),
    currentVersionId: text("current_version_id").references((): AnySQLiteColumn => gameVersions.id, {
      onDelete: "set null",
    }),
    isHidden: bool("is_hidden").notNull().default(false),
    hiddenReason: text("hidden_reason"),
    featuredRank: integer("featured_rank"),
    // denormalized counters
    downloadCount: integer("download_count").notNull().default(0),
    wishlistCount: integer("wishlist_count").notNull().default(0),
    followerCount: integer("follower_count").notNull().default(0),
    viewCount: integer("view_count").notNull().default(0),
    reviewPositive: integer("review_positive").notNull().default(0),
    reviewTotal: integer("review_total").notNull().default(0),
    /** 0..1 Wilson lower bound of positive share; used for "Top rated". */
    ratingScore: real("rating_score").notNull().default(0),
    totalPlaytimeMinutes: integer("total_playtime_minutes").notNull().default(0),
    /** Recomputed hourly from the last 7 days of stats. */
    popularityScore: real("popularity_score").notNull().default(0),
    releaseNotifiedAt: ts("release_notified_at"),
    createdAt: createdAt(),
    updatedAt: createdAt("updated_at"),
  },
  (t) => [
    uniqueIndex("games_slug_uq").on(t.slug),
    index("games_browse_idx").on(t.status, t.isHidden, t.releaseAt),
    index("games_popularity_idx").on(t.popularityScore),
    index("games_rating_idx").on(t.ratingScore),
    index("games_downloads_idx").on(t.downloadCount),
    index("games_owner_idx").on(t.ownerId),
    index("games_title_idx").on(sql`${t.title} COLLATE NOCASE`),
    index("games_featured_idx").on(t.featuredRank),
    index("games_release_notify_idx").on(t.releaseNotifiedAt, t.releaseAt),
  ],
);

export const gameMedia = sqliteTable(
  "game_media",
  {
    id: text("id").primaryKey(),
    gameId: text("game_id")
      .notNull()
      .references(() => games.id, { onDelete: "cascade" }),
    type: text("type", { enum: MEDIA_TYPES }).notNull(),
    url: text("url").notNull(),
    storageKey: text("storage_key"),
    width: integer("width"),
    height: integer("height"),
    sortOrder: integer("sort_order").notNull().default(0),
    createdAt: createdAt(),
  },
  (t) => [index("game_media_game_idx").on(t.gameId, t.type, t.sortOrder)],
);

export const tags = sqliteTable(
  "tags",
  {
    id: text("id").primaryKey(),
    slug: text("slug").notNull(),
    name: text("name").notNull(),
    isPreset: bool("is_preset").notNull().default(false),
  },
  (t) => [uniqueIndex("tags_slug_uq").on(t.slug)],
);

export const gameTags = sqliteTable(
  "game_tags",
  {
    gameId: text("game_id")
      .notNull()
      .references(() => games.id, { onDelete: "cascade" }),
    tagId: text("tag_id")
      .notNull()
      .references(() => tags.id, { onDelete: "cascade" }),
  },
  (t) => [primaryKey({ columns: [t.gameId, t.tagId] }), index("game_tags_tag_idx").on(t.tagId, t.gameId)],
);

export const gameVersions = sqliteTable(
  "game_versions",
  {
    id: text("id").primaryKey(),
    gameId: text("game_id")
      .notNull()
      .references(() => games.id, { onDelete: "cascade" }),
    version: text("version").notNull(),
    githubUrl: text("github_url").notNull(),
    githubOwner: text("github_owner").notNull(),
    githubRepo: text("github_repo").notNull(),
    githubReleaseId: integer("github_release_id").notNull(),
    githubTag: text("github_tag").notNull(),
    patchNotesMd: text("patch_notes_md").notNull().default(""),
    releaseAt: ts("release_at"),
    notifiedAt: ts("notified_at"),
    createdAt: createdAt(),
  },
  (t) => [
    index("game_versions_game_idx").on(t.gameId, t.createdAt),
    uniqueIndex("game_versions_release_uq").on(t.gameId, t.githubReleaseId),
  ],
);

export const versionAssets = sqliteTable(
  "version_assets",
  {
    id: text("id").primaryKey(),
    versionId: text("version_id")
      .notNull()
      .references(() => gameVersions.id, { onDelete: "cascade" }),
    os: text("os", { enum: PLATFORMS }).notNull(),
    fileName: text("file_name").notNull(),
    sizeBytes: integer("size_bytes").notNull(),
    downloadUrl: text("download_url").notNull(),
    sha256: text("sha256"),
    archiveType: text("archive_type", { enum: ARCHIVE_TYPES }).notNull(),
    /** Path (relative to the install folder) of the file to launch. */
    launchExecutable: text("launch_executable"),
  },
  (t) => [uniqueIndex("version_assets_os_uq").on(t.versionId, t.os)],
);
