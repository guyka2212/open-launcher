import { index, integer, primaryKey, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";
import { FRIENDSHIP_STATUSES, NOTIFICATION_TYPES } from "@open-launcher/shared";
import { bool, createdAt, ts } from "./_helpers";
import { users } from "./users";
import { games } from "./games";

const userCol = (name: string) =>
  text(name)
    .notNull()
    .references(() => users.id, { onDelete: "cascade" });
const gameCol = () =>
  text("game_id")
    .notNull()
    .references(() => games.id, { onDelete: "cascade" });

export const wishlists = sqliteTable(
  "wishlists",
  {
    userId: userCol("user_id"),
    gameId: gameCol(),
    createdAt: createdAt(),
    notifiedAt: ts("notified_at"),
  },
  (t) => [primaryKey({ columns: [t.userId, t.gameId] }), index("wishlists_game_idx").on(t.gameId)],
);

export const followsGames = sqliteTable(
  "follows_games",
  { userId: userCol("user_id"), gameId: gameCol(), createdAt: createdAt() },
  (t) => [primaryKey({ columns: [t.userId, t.gameId] }), index("follows_games_game_idx").on(t.gameId)],
);

export const followsDevelopers = sqliteTable(
  "follows_developers",
  { followerId: userCol("follower_id"), developerId: userCol("developer_id"), createdAt: createdAt() },
  (t) => [
    primaryKey({ columns: [t.followerId, t.developerId] }),
    index("follows_dev_dev_idx").on(t.developerId),
  ],
);

export const profileShowcase = sqliteTable(
  "profile_showcase",
  { userId: userCol("user_id"), gameId: gameCol(), sortOrder: integer("sort_order").notNull().default(0) },
  (t) => [primaryKey({ columns: [t.userId, t.gameId] })],
);

export const reviews = sqliteTable(
  "reviews",
  {
    id: text("id").primaryKey(),
    gameId: gameCol(),
    userId: userCol("user_id"),
    isPositive: bool("is_positive").notNull(),
    body: text("body").notNull(),
    playtimeAtReview: integer("playtime_at_review").notNull().default(0),
    helpfulCount: integer("helpful_count").notNull().default(0),
    unhelpfulCount: integer("unhelpful_count").notNull().default(0),
    isHidden: bool("is_hidden").notNull().default(false),
    createdAt: createdAt(),
    updatedAt: createdAt("updated_at"),
  },
  (t) => [
    uniqueIndex("reviews_game_user_uq").on(t.gameId, t.userId),
    index("reviews_game_created_idx").on(t.gameId, t.createdAt),
    index("reviews_game_helpful_idx").on(t.gameId, t.helpfulCount),
    index("reviews_user_idx").on(t.userId),
  ],
);

export const reviewVotes = sqliteTable(
  "review_votes",
  {
    reviewId: text("review_id")
      .notNull()
      .references(() => reviews.id, { onDelete: "cascade" }),
    userId: userCol("user_id"),
    helpful: bool("helpful").notNull(),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.reviewId, t.userId] })],
);

/** One public developer reply per review. */
export const reviewReplies = sqliteTable("review_replies", {
  reviewId: text("review_id")
    .primaryKey()
    .references(() => reviews.id, { onDelete: "cascade" }),
  authorId: userCol("author_id"),
  body: text("body").notNull(),
  createdAt: createdAt(),
  updatedAt: createdAt("updated_at"),
});

/** Stored once per pair: user_low_id < user_high_id. */
export const friendships = sqliteTable(
  "friendships",
  {
    id: text("id").primaryKey(),
    userLowId: userCol("user_low_id"),
    userHighId: userCol("user_high_id"),
    requesterId: userCol("requester_id"),
    status: text("status", { enum: FRIENDSHIP_STATUSES }).notNull().default("pending"),
    createdAt: createdAt(),
    respondedAt: ts("responded_at"),
  },
  (t) => [
    uniqueIndex("friendships_pair_uq").on(t.userLowId, t.userHighId),
    index("friendships_high_idx").on(t.userHighId),
  ],
);

export const newsPosts = sqliteTable(
  "news_posts",
  {
    id: text("id").primaryKey(),
    gameId: gameCol(),
    authorId: userCol("author_id"),
    title: text("title").notNull(),
    bodyMd: text("body_md").notNull(),
    isHidden: bool("is_hidden").notNull().default(false),
    createdAt: createdAt(),
    updatedAt: createdAt("updated_at"),
  },
  (t) => [index("news_game_created_idx").on(t.gameId, t.createdAt)],
);

export const notifications = sqliteTable(
  "notifications",
  {
    id: text("id").primaryKey(),
    userId: userCol("user_id"),
    type: text("type", { enum: NOTIFICATION_TYPES }).notNull(),
    actorId: text("actor_id").references(() => users.id, { onDelete: "set null" }),
    gameId: text("game_id").references(() => games.id, { onDelete: "cascade" }),
    refId: text("ref_id"),
    data: text("data", { mode: "json" }).$type<Record<string, unknown>>(),
    readAt: ts("read_at"),
    createdAt: createdAt(),
  },
  (t) => [index("notifications_user_idx").on(t.userId, t.readAt, t.createdAt)],
);
