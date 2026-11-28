import { index, integer, primaryKey, sqliteTable, text } from "drizzle-orm/sqlite-core";
import { REPORT_REASONS, REPORT_STATUSES, REPORT_TARGETS } from "@open-launcher/shared";
import { createdAt, ts } from "./_helpers";
import { users } from "./users";
import { games } from "./games";

export const reports = sqliteTable(
  "reports",
  {
    id: text("id").primaryKey(),
    reporterId: text("reporter_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    targetType: text("target_type", { enum: REPORT_TARGETS }).notNull(),
    targetId: text("target_id").notNull(),
    reason: text("reason", { enum: REPORT_REASONS }).notNull(),
    details: text("details").notNull().default(""),
    status: text("status", { enum: REPORT_STATUSES }).notNull().default("open"),
    resolvedBy: text("resolved_by").references(() => users.id, { onDelete: "set null" }),
    resolutionNote: text("resolution_note"),
    resolvedAt: ts("resolved_at"),
    createdAt: createdAt(),
  },
  (t) => [
    index("reports_status_idx").on(t.status, t.createdAt),
    index("reports_target_idx").on(t.targetType, t.targetId),
    index("reports_reporter_idx").on(t.reporterId, t.targetType, t.targetId),
  ],
);

export const adminActions = sqliteTable(
  "admin_actions",
  {
    id: text("id").primaryKey(),
    adminId: text("admin_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    action: text("action").notNull(),
    targetType: text("target_type").notNull(),
    targetId: text("target_id").notNull(),
    reason: text("reason"),
    createdAt: createdAt(),
  },
  (t) => [index("admin_actions_created_idx").on(t.createdAt)],
);

export const gameStatsDaily = sqliteTable(
  "game_stats_daily",
  {
    gameId: text("game_id")
      .notNull()
      .references(() => games.id, { onDelete: "cascade" }),
    /** YYYY-MM-DD (UTC). */
    day: text("day").notNull(),
    views: integer("views").notNull().default(0),
    downloads: integer("downloads").notNull().default(0),
    wishlists: integer("wishlists").notNull().default(0),
    followers: integer("followers").notNull().default(0),
    playtimeMinutes: integer("playtime_minutes").notNull().default(0),
    reviewsPositive: integer("reviews_positive").notNull().default(0),
    reviewsNegative: integer("reviews_negative").notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.gameId, t.day] }), index("stats_day_idx").on(t.day)],
);
