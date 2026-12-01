import type { AgeRating, ArchiveType, GameStatus, Platform } from "./constants";
import type { MediaItem, SysReqView } from "./api-types";

export interface InspectAsset {
  fileName: string;
  sizeBytes: number;
  sha256: string | null;
  /** Best guess from the file name; null when it could not tell. */
  guessOs: Platform | null;
  archiveType: ArchiveType;
}

export interface InspectResult {
  owner: string;
  repo: string;
  tag: string;
  releaseId: number;
  name: string;
  publishedAt: number | null;
  prerelease: boolean;
  body: string;
  assets: InspectAsset[];
}

export interface CreatorGameSummary {
  id: string;
  slug: string;
  title: string;
  status: GameStatus;
  isHidden: boolean;
  coverUrl: string | null;
  releaseAt: number | null;
  publishedAt: number | null;
  updatedAt: number;
  downloadCount: number;
  wishlistCount: number;
  followerCount: number;
  reviewPositive: number;
  reviewTotal: number;
  totalPlaytimeMinutes: number;
}

export interface CreatorVersion {
  id: string;
  version: string;
  githubUrl: string;
  githubTag: string;
  patchNotesMd: string;
  createdAt: number;
  isCurrent: boolean;
  assets: {
    os: Platform;
    fileName: string;
    sizeBytes: number;
    sha256: string | null;
    archiveType: ArchiveType;
    launchExecutable: string | null;
  }[];
}

export interface CreatorGame extends CreatorGameSummary {
  shortDescription: string;
  descriptionMd: string;
  genre: string | null;
  ageRating: AgeRating;
  platforms: Platform[];
  languages: string[];
  sysReq: SysReqView | null;
  websiteUrl: string | null;
  discordUrl: string | null;
  sourceUrl: string | null;
  trailerYoutubeId: string | null;
  cloudSavePath: string | null;
  hiddenReason: string | null;
  tags: string[];
  media: MediaItem[];
  versions: CreatorVersion[];
  achievements: { apiName: string; name: string; description: string; hidden: boolean; unlockCount: number }[];
  /** Human-readable reasons the game can't be published yet (empty = ready). */
  publishIssues: string[];
}

export interface DailyStat {
  day: string;
  views: number;
  downloads: number;
  wishlists: number;
  followers: number;
  playtimeMinutes: number;
  reviewsPositive: number;
  reviewsNegative: number;
}

export interface CreatorStats {
  days: DailyStat[];
  totals: Omit<DailyStat, "day">;
}
