import { blob, index, integer, primaryKey, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";
import { bool, createdAt, ts } from "./_helpers";
import { users } from "./users";
import { games } from "./games";

/** Direct messages between friends. */
export const messages = sqliteTable(
  "messages",
  {
    id: text("id").primaryKey(),
    senderId: text("sender_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    recipientId: text("recipient_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    body: text("body").notNull(),
    readAt: ts("read_at"),
    createdAt: createdAt(),
  },
  (t) => [
    index("messages_pair_idx").on(t.senderId, t.recipientId, t.createdAt),
    index("messages_inbox_idx").on(t.recipientId, t.readAt),
  ],
);

/** Achievements a developer defines for a game. `apiName` is what the game sends to unlock it. */
export const achievements = sqliteTable(
  "achievements",
  {
    id: text("id").primaryKey(),
    gameId: text("game_id")
      .notNull()
      .references(() => games.id, { onDelete: "cascade" }),
    apiName: text("api_name").notNull(),
    name: text("name").notNull(),
    description: text("description").notNull().default(""),
    /** Hidden achievements show "???" until unlocked. */
    hidden: bool("hidden").notNull().default(false),
    sortOrder: integer("sort_order").notNull().default(0),
    unlockCount: integer("unlock_count").notNull().default(0),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("achievements_api_uq").on(t.gameId, t.apiName)],
);

export const userAchievements = sqliteTable(
  "user_achievements",
  {
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    achievementId: text("achievement_id")
      .notNull()
      .references(() => achievements.id, { onDelete: "cascade" }),
    unlockedAt: ts("unlocked_at").notNull(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.achievementId] }), index("user_achievements_ach_idx").on(t.achievementId)],
);

/** One zipped save folder per player and game (latest only). */
export const cloudSaves = sqliteTable(
  "cloud_saves",
  {
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    gameId: text("game_id")
      .notNull()
      .references(() => games.id, { onDelete: "cascade" }),
    sha256: text("sha256").notNull(),
    sizeBytes: integer("size_bytes").notNull(),
    data: blob("data", { mode: "buffer" }).notNull(),
    /** Device that uploaded it, so a launcher knows whether the cloud copy came from elsewhere. */
    deviceName: text("device_name").notNull().default(""),
    updatedAt: ts("updated_at").notNull(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.gameId] })],
);
