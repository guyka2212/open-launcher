import { z } from "zod";
import type { AgeRating, ArchiveType, Platform } from "./constants";
import { PLATFORMS } from "./constants";
import type { ReviewLabel } from "./rating";

export interface ReviewSummary {
  positive: number;
  total: number;
  /** 0-100, null when there are no reviews. */
  percent: number | null;
  label: ReviewLabel;
}

export interface GameCard {
  id: string;
  slug: string;
  title: string;
  shortDescription: string;
  coverUrl: string | null;
  headerUrl: string | null;
  tags: string[];
  platforms: Platform[];
  releaseAt: number | null;
  isUpcoming: boolean;
  reviews: ReviewSummary;
  downloadCount: number;
  wishlistCount: number;
}

export interface TagWithCount {
  slug: string;
  name: string;
  count: number;
}

export interface StoreHome {
  featured: GameCard[];
  newReleases: GameCard[];
  comingSoon: GameCard[];
  popularThisWeek: GameCard[];
  topRated: GameCard[];
  tags: TagWithCount[];
}

export interface Page<T> {
  items: T[];
  nextCursor: string | null;
  total?: number;
}

export interface DeveloperSummary {
  id: string;
  username: string;
  displayName: string;
  avatarUrl: string | null;
}

export interface MediaItem {
  id: string;
  type: "cover" | "header" | "screenshot" | "trailer";
  url: string;
  width: number | null;
  height: number | null;
}

export interface SysReqView {
  min: Record<"os" | "cpu" | "ram" | "gpu" | "storage", string>;
  rec: Record<"os" | "cpu" | "ram" | "gpu" | "storage", string>;
}

export interface GameDetail extends GameCard {
  descriptionMd: string;
  genre: string | null;
  ageRating: AgeRating;
  status: "draft" | "published" | "unlisted";
  languages: string[];
  sysReq: SysReqView | null;
  links: { website: string | null; discord: string | null; source: string | null };
  trailerYoutubeId: string | null;
  media: MediaItem[];
  tagsDetailed: { slug: string; name: string }[];
  developer: DeveloperSummary;
  followerCount: number;
  currentVersion: {
    id: string;
    version: string;
    createdAt: number;
    /** Which OSes have a build, and how big it is. Download URLs are never included here. */
    builds: { os: Platform; sizeBytes: number }[];
  } | null;
  /** Present when the request is signed in. */
  viewer?: { inLibrary: boolean; wishlisted: boolean; following: boolean; isOwner: boolean };
}

export interface ReviewView {
  id: string;
  isPositive: boolean;
  body: string;
  playtimeAtReview: number;
  helpfulCount: number;
  unhelpfulCount: number;
  createdAt: number;
  updatedAt: number;
  author: DeveloperSummary;
  reply: { body: string; createdAt: number; author: DeveloperSummary } | null;
}

export interface NewsView {
  id: string;
  title: string;
  bodyMd: string;
  createdAt: number;
  author: DeveloperSummary;
}

export interface VersionView {
  id: string;
  version: string;
  patchNotesMd: string;
  createdAt: number;
  platforms: Platform[];
}

export interface DeveloperPage extends DeveloperSummary {
  bio: string;
  followerCount: number;
  games: GameCard[];
  viewer?: { following: boolean };
}

export interface SuggestItem {
  id: string;
  slug: string;
  title: string;
  coverUrl: string | null;
  isUpcoming: boolean;
}

export interface DownloadInfo {
  gameId: string;
  versionId: string;
  version: string;
  os: Platform;
  fileName: string;
  sizeBytes: number;
  url: string;
  sha256: string | null;
  archiveType: ArchiveType;
  launchExecutable: string | null;
}

// ---------- query schemas ----------
export const SEARCH_SORTS = ["relevance", "newest", "downloads", "rating", "release_date"] as const;
export type SearchSort = (typeof SEARCH_SORTS)[number];

const csv = z
  .union([z.string(), z.array(z.string())])
  .transform((v) => (Array.isArray(v) ? v : v.split(",")).map((s) => s.trim()).filter(Boolean))
  .pipe(z.array(z.string().max(40)).max(20));

export const gameSearchQuery = z.object({
  q: z.string().trim().max(100).optional(),
  tags: csv.optional(),
  platform: z.enum(PLATFORMS).optional(),
  release: z.enum(["released", "upcoming"]).optional(),
  minRating: z.coerce.number().int().min(0).max(100).optional(),
  sort: z.enum(SEARCH_SORTS).default("relevance"),
  cursor: z.string().regex(/^\d{1,6}$/).optional(),
  limit: z.coerce.number().int().min(1).max(50).default(24),
});
export type GameSearchQuery = z.input<typeof gameSearchQuery>;

export const reviewListQuery = z.object({
  sort: z.enum(["helpful", "recent"]).default("helpful"),
  filter: z.enum(["all", "positive", "negative"]).default("all"),
  cursor: z.string().regex(/^\d{1,6}$/).optional(),
  limit: z.coerce.number().int().min(1).max(50).default(10),
});

export interface NotificationView {
  id: string;
  type: "game_released" | "game_updated" | "friend_request" | "friend_accepted" | "review_reply" | "news";
  createdAt: number;
  read: boolean;
  actor: DeveloperSummary | null;
  game: { id: string; slug: string; title: string; coverUrl: string | null } | null;
  refId: string | null;
}

export interface LibraryItem {
  gameId: string;
  slug: string;
  title: string;
  coverUrl: string | null;
  headerUrl: string | null;
  platforms: Platform[];
  developer: DeveloperSummary;
  addedAt: number;
  favorite: boolean;
  hidden: boolean;
  playtimeMinutes: number;
  lastPlayedAt: number | null;
  autoUpdate: "auto" | "ask" | "never";
  releaseAt: number | null;
  isUpcoming: boolean;
  /** False when the game was unpublished or hidden; installed copies still play. */
  available: boolean;
  /** Save folder to sync, set by the developer (null = no cloud saves). */
  cloudSavePath: string | null;
  currentVersion: { id: string; version: string } | null;
}

export interface UpdateInfo {
  gameId: string;
  versionId: string;
  version: string;
  patchNotesMd: string;
}

export interface CollectionView {
  id: string;
  name: string;
  description: string;
  isPublic: boolean;
  shareSlug: string;
  gameIds: string[];
  createdAt: number;
}

export interface PublicCollection {
  name: string;
  description: string;
  owner: DeveloperSummary;
  games: GameCard[];
}

export interface MyReview {
  id: string;
  isPositive: boolean;
  body: string;
  createdAt: number;
  updatedAt: number;
}

export interface Presence {
  online: boolean;
  /** Game being played right now, when visible to the viewer. */
  playing: { id: string; slug: string; title: string } | null;
}

export interface UserSummary extends DeveloperSummary {
  presence?: Presence;
}

export type FriendState = "none" | "friends" | "request_sent" | "request_received" | "blocked" | "self";

export interface ProfileView extends DeveloperSummary {
  bio: string;
  createdAt: number;
  role: "user" | "admin";
  presence: Presence;
  friendState: FriendState;
  stats: { games: number; playtimeMinutes: number; reviews: number; friends: number; published: number };
  showcase: GameCard[];
  recentlyPlayed: { game: GameCard; playtimeMinutes: number; lastPlayedAt: number }[];
  reviews: { game: { id: string; slug: string; title: string; coverUrl: string | null }; isPositive: boolean; body: string; createdAt: number }[];
}

export interface FriendsView {
  friends: UserSummary[];
  incoming: UserSummary[];
  outgoing: UserSummary[];
}

export type FeedItem =
  | { kind: "played"; at: number; user: DeveloperSummary; game: { id: string; slug: string; title: string; coverUrl: string | null }; minutes: number }
  | { kind: "review"; at: number; user: DeveloperSummary; game: { id: string; slug: string; title: string; coverUrl: string | null }; isPositive: boolean; body: string }
  | { kind: "published"; at: number; user: DeveloperSummary; game: { id: string; slug: string; title: string; coverUrl: string | null } }
  | { kind: "news"; at: number; user: DeveloperSummary; game: { id: string; slug: string; title: string; coverUrl: string | null }; title: string; postId: string };

// ---------- admin ----------
export interface AdminOverview {
  users: number;
  games: number;
  published: number;
  openReports: number;
  reviews: number;
  newUsers7d: number;
}

export interface AdminReport {
  id: string;
  targetType: "game" | "review" | "user";
  targetId: string;
  reason: string;
  details: string;
  status: "open" | "resolved" | "dismissed";
  createdAt: number;
  reporter: DeveloperSummary;
  /** Short description of what was reported, with a link target. */
  target: { label: string; slug?: string; username?: string; hidden: boolean; body?: string } | null;
  resolutionNote: string | null;
}

export interface AdminGame {
  id: string;
  slug: string;
  title: string;
  status: "draft" | "published" | "unlisted";
  isHidden: boolean;
  hiddenReason: string | null;
  featuredRank: number | null;
  owner: DeveloperSummary;
  downloadCount: number;
  createdAt: number;
}

export interface AdminUser extends DeveloperSummary {
  role: "user" | "admin";
  isBanned: boolean;
  banReason: string | null;
  createdAt: number;
  lastSeenAt: number | null;
}

export interface AdminAction {
  id: string;
  action: string;
  targetType: string;
  targetId: string;
  reason: string | null;
  createdAt: number;
  admin: DeveloperSummary;
}

export interface DeviceView {
  id: string;
  name: string;
  platform: Platform;
  lastSeenAt: number | null;
  /** Seen in the last 10 minutes. */
  online: boolean;
}

export interface RemoteInstallView {
  id: string;
  deviceId: string;
  status: "pending" | "started" | "done" | "failed" | "cancelled";
  createdAt: number;
  updatedAt: number;
  game: { id: string; slug: string; title: string; coverUrl: string | null };
}

export interface ChatMessage {
  id: string;
  fromMe: boolean;
  body: string;
  createdAt: number;
  read: boolean;
}

export interface Conversation {
  user: UserSummary;
  last: ChatMessage | null;
  unread: number;
}

export interface AchievementView {
  apiName: string;
  name: string;
  description: string;
  hidden: boolean;
  /** Share of players who own the game and unlocked it, 0-100. */
  percent: number;
  /** Present when signed in. */
  unlockedAt?: number | null;
}

export interface CloudSaveInfo {
  sha256: string;
  sizeBytes: number;
  updatedAt: number;
  deviceName: string;
}
