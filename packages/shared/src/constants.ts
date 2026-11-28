export const PLATFORMS = ["windows", "linux", "macos", "android"] as const;
export type Platform = (typeof PLATFORMS)[number];

export const AGE_RATINGS = ["everyone", "teen", "mature"] as const;
export type AgeRating = (typeof AGE_RATINGS)[number];

export const GAME_STATUSES = ["draft", "published", "unlisted"] as const;
export type GameStatus = (typeof GAME_STATUSES)[number];

export const MEDIA_TYPES = ["cover", "header", "screenshot", "trailer"] as const;
export type MediaType = (typeof MEDIA_TYPES)[number];

export const AUTO_UPDATE_MODES = ["auto", "ask", "never"] as const;
export type AutoUpdateMode = (typeof AUTO_UPDATE_MODES)[number];

export const USER_ROLES = ["user", "admin"] as const;
export type UserRole = (typeof USER_ROLES)[number];

export const REPORT_TARGETS = ["game", "review", "user"] as const;
export const REPORT_REASONS = ["spam", "malware", "inappropriate", "copyright", "other"] as const;
export const REPORT_STATUSES = ["open", "resolved", "dismissed"] as const;

export const NOTIFICATION_TYPES = [
  "game_released",
  "game_updated",
  "friend_request",
  "friend_accepted",
  "review_reply",
  "news",
] as const;
export type NotificationType = (typeof NOTIFICATION_TYPES)[number];

export const FRIENDSHIP_STATUSES = ["pending", "accepted", "blocked"] as const;
export const REMOTE_INSTALL_STATUSES = ["pending", "started", "done", "failed", "cancelled"] as const;

export const ARCHIVE_TYPES = ["zip", "tar.gz", "exe", "msi", "appimage", "dmg", "apk", "raw"] as const;
export type ArchiveType = (typeof ARCHIVE_TYPES)[number];

export const PRESET_TAGS = [
  "Action",
  "Adventure",
  "RPG",
  "Strategy",
  "Simulation",
  "Racing",
  "Sports",
  "Puzzle",
  "Horror",
  "Platformer",
  "Shooter",
  "Multiplayer",
  "Co-op",
  "Singleplayer",
  "Open World",
  "Pixel Art",
  "3D",
  "2D",
  "VR",
  "Casual",
  "Indie",
  "Free",
  "Roguelike",
  "Survival",
  "Sandbox",
  "Story Rich",
  "Retro",
  "Arcade",
  "Fighting",
  "Music",
] as const;

export const GENRES = [
  "Action",
  "Adventure",
  "RPG",
  "Strategy",
  "Simulation",
  "Racing",
  "Sports",
  "Puzzle",
  "Horror",
  "Platformer",
  "Shooter",
  "Casual",
  "Other",
] as const;

export const LIMITS = {
  titleMax: 100,
  shortDescriptionMax: 300,
  descriptionMax: 50_000,
  tagsMax: 20,
  customTagsMax: 5,
  tagNameMax: 32,
  screenshotsMin: 3,
  screenshotsMax: 20,
  reviewMax: 8_000,
  bioMax: 500,
  displayNameMax: 50,
  collectionNameMax: 60,
  newsTitleMax: 120,
  newsBodyMax: 20_000,
  patchNotesMax: 20_000,
  reportDetailsMax: 2_000,
} as const;

/** Access token lifetime (seconds) and refresh token lifetime (seconds). */
export const TOKEN_TTL = {
  access: 15 * 60,
  refresh: 30 * 24 * 60 * 60,
} as const;
