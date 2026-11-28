import { index, integer, primaryKey, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";
import { AUTO_UPDATE_MODES, REMOTE_INSTALL_STATUSES } from "@open-launcher/shared";
import { bool, createdAt, ts } from "./_helpers";
import { devices, users } from "./users";
import { games } from "./games";

const userRef = () =>
  text("user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" });
const gameRef = () =>
  text("game_id")
    .notNull()
    .references(() => games.id, { onDelete: "cascade" });

export const libraryEntries = sqliteTable(
  "library_entries",
  {
    userId: userRef(),
    gameId: gameRef(),
    addedAt: createdAt("added_at"),
    favorite: bool("favorite").notNull().default(false),
    hidden: bool("hidden").notNull().default(false),
    playtimeMinutes: integer("playtime_minutes").notNull().default(0),
    lastPlayedAt: ts("last_played_at"),
    autoUpdate: text("auto_update", { enum: AUTO_UPDATE_MODES }).notNull().default("auto"),
  },
  (t) => [
    primaryKey({ columns: [t.userId, t.gameId] }),
    index("library_user_played_idx").on(t.userId, t.lastPlayedAt),
    index("library_game_idx").on(t.gameId),
  ],
);

/** Each launch of a game. id is created by the client so re-sending a session is a no-op. */
export const playSessions = sqliteTable(
  "play_sessions",
  {
    id: text("id").primaryKey(),
    userId: userRef(),
    gameId: gameRef(),
    startedAt: ts("started_at").notNull(),
    endedAt: ts("ended_at").notNull(),
    minutes: integer("minutes").notNull(),
  },
  (t) => [index("play_sessions_game_idx").on(t.gameId, t.startedAt), index("play_sessions_user_idx").on(t.userId)],
);

export const collections = sqliteTable(
  "collections",
  {
    id: text("id").primaryKey(),
    userId: userRef(),
    name: text("name").notNull(),
    description: text("description").notNull().default(""),
    isPublic: bool("is_public").notNull().default(false),
    shareSlug: text("share_slug").notNull(),
    sortOrder: integer("sort_order").notNull().default(0),
    copiedFromId: text("copied_from_id"),
    createdAt: createdAt(),
    updatedAt: createdAt("updated_at"),
  },
  (t) => [uniqueIndex("collections_share_uq").on(t.shareSlug), index("collections_user_idx").on(t.userId, t.sortOrder)],
);

export const collectionGames = sqliteTable(
  "collection_games",
  {
    collectionId: text("collection_id")
      .notNull()
      .references(() => collections.id, { onDelete: "cascade" }),
    gameId: gameRef(),
    sortOrder: integer("sort_order").notNull().default(0),
    addedAt: createdAt("added_at"),
  },
  (t) => [primaryKey({ columns: [t.collectionId, t.gameId] }), index("collection_games_order_idx").on(t.collectionId, t.sortOrder)],
);

/** "Install on my PC" requests sent from the phone app (or another device). */
export const remoteInstalls = sqliteTable(
  "remote_installs",
  {
    id: text("id").primaryKey(),
    userId: userRef(),
    deviceId: text("device_id")
      .notNull()
      .references(() => devices.id, { onDelete: "cascade" }),
    gameId: gameRef(),
    status: text("status", { enum: REMOTE_INSTALL_STATUSES }).notNull().default("pending"),
    createdAt: createdAt(),
    updatedAt: createdAt("updated_at"),
  },
  (t) => [index("remote_installs_device_idx").on(t.deviceId, t.status)],
);
