import { index, integer, primaryKey, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";
import { PLATFORMS, USER_ROLES } from "@open-launcher/shared";
import { bool, createdAt, ts } from "./_helpers";

export const users = sqliteTable(
  "users",
  {
    id: text("id").primaryKey(),
    username: text("username").notNull(),
    displayName: text("display_name").notNull(),
    avatarUrl: text("avatar_url"),
    bio: text("bio").notNull().default(""),
    role: text("role", { enum: USER_ROLES }).notNull().default("user"),
    isBanned: bool("is_banned").notNull().default(false),
    banReason: text("ban_reason"),
    bannedAt: ts("banned_at"),
    lastSeenAt: ts("last_seen_at"),
    /** Game the user is playing right now (presence). Not an FK so deleting a game never blocks. */
    currentGameId: text("current_game_id"),
    presenceUpdatedAt: ts("presence_updated_at"),
    createdAt: createdAt(),
    updatedAt: createdAt("updated_at"),
  },
  (t) => [uniqueIndex("users_username_uq").on(t.username)],
);

export const oauthAccounts = sqliteTable(
  "oauth_accounts",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    provider: text("provider", { enum: ["github"] }).notNull(),
    providerAccountId: text("provider_account_id").notNull(),
    providerUsername: text("provider_username").notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("oauth_provider_account_uq").on(t.provider, t.providerAccountId),
    index("oauth_user_idx").on(t.userId),
  ],
);

/** Pending OAuth round-trips (state → PKCE challenge + where to send the user back). */
export const oauthStates = sqliteTable("oauth_states", {
  state: text("state").primaryKey(),
  codeChallenge: text("code_challenge").notNull(),
  redirectPort: integer("redirect_port"),
  redirectApp: text("redirect_app", { enum: ["android"] }),
  expiresAt: ts("expires_at").notNull(),
});

/** One-time codes handed to the app after GitHub login, exchanged for tokens with the PKCE verifier. */
export const authCodes = sqliteTable("auth_codes", {
  codeHash: text("code_hash").primaryKey(),
  userId: text("user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  codeChallenge: text("code_challenge").notNull(),
  expiresAt: ts("expires_at").notNull(),
  usedAt: ts("used_at"),
});

export const refreshTokens = sqliteTable(
  "refresh_tokens",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    tokenHash: text("token_hash").notNull(),
    familyId: text("family_id").notNull(),
    expiresAt: ts("expires_at").notNull(),
    revokedAt: ts("revoked_at"),
    replacedBy: text("replaced_by"),
    userAgent: text("user_agent"),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("refresh_token_hash_uq").on(t.tokenHash),
    index("refresh_user_idx").on(t.userId),
    index("refresh_family_idx").on(t.familyId),
  ],
);

/** A user's launcher installs (PCs and phones), used for remote install. */
export const devices = sqliteTable(
  "devices",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    platform: text("platform", { enum: PLATFORMS }).notNull(),
    lastSeenAt: ts("last_seen_at"),
    createdAt: createdAt(),
  },
  (t) => [index("devices_user_idx").on(t.userId)],
);

/** Fixed-window rate limit counters. key = "<bucket>:<ip or user id>". */
export const rateLimits = sqliteTable(
  "rate_limits",
  {
    key: text("key").notNull(),
    windowStart: integer("window_start").notNull(),
    count: integer("count").notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.key, t.windowStart] })],
);
