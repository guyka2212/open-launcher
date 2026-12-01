import { z } from "zod";
import { AGE_RATINGS, AUTO_UPDATE_MODES, GENRES, LIMITS, PLATFORMS, REPORT_REASONS, REPORT_TARGETS } from "./constants";

// ---------- common ----------
export const idSchema = z.string().min(1).max(64).regex(/^[A-Za-z0-9_-]+$/);
export const slugSchema = z.string().min(1).max(120).regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
export const httpsUrl = z
  .string()
  .trim()
  .max(500)
  .url()
  .refine((u) => u.startsWith("https://"), "Must be an https:// link");

export const paginationQuery = z.object({
  cursor: z.string().max(200).optional(),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});

// ---------- auth ----------
/** PKCE verifier/challenge per RFC 7636: 43-128 chars of [A-Za-z0-9-._~]. */
const pkce = z.string().min(43).max(128).regex(/^[A-Za-z0-9\-._~]+$/);

export const authStartQuery = z
  .object({
    code_challenge: pkce,
    /** Desktop: loopback port. */
    redirect_port: z.coerce.number().int().min(1024).max(65535).optional(),
    /** Android: deep link scheme target. */
    redirect_app: z.literal("android").optional(),
  })
  .refine((v) => (v.redirect_port === undefined) !== (v.redirect_app === undefined), {
    message: "Provide exactly one of redirect_port or redirect_app",
  });

export const tokenExchangeBody = z.object({
  code: z.string().min(20).max(200),
  code_verifier: pkce,
});

export const refreshBody = z.object({
  refresh_token: z.string().min(20).max(200),
});

export interface TokenPair {
  access_token: string;
  access_expires_at: number;
  refresh_token: string;
  refresh_expires_at: number;
}

// ---------- system requirements ----------
const reqLevel = z.object({
  os: z.string().max(100).default(""),
  cpu: z.string().max(100).default(""),
  ram: z.string().max(50).default(""),
  gpu: z.string().max(100).default(""),
  storage: z.string().max(50).default(""),
});
export const sysReqSchema = z.object({ min: reqLevel, rec: reqLevel });
export type SysReq = z.infer<typeof sysReqSchema>;

// ---------- games ----------
const youtubeId = z
  .string()
  .trim()
  .transform((v, ctx) => {
    const id = extractYoutubeId(v);
    if (!id) {
      ctx.addIssue({ code: "custom", message: "Not a valid YouTube link" });
      return z.NEVER;
    }
    return id;
  });

export function extractYoutubeId(input: string): string | null {
  const s = input.trim();
  if (/^[A-Za-z0-9_-]{11}$/.test(s)) return s;
  try {
    const u = new URL(s);
    const host = u.hostname.replace(/^www\.|^m\./, "");
    let id: string | null = null;
    if (host === "youtu.be") id = u.pathname.slice(1);
    else if (host === "youtube.com" || host === "youtube-nocookie.com") {
      if (u.pathname === "/watch") id = u.searchParams.get("v");
      else {
        const m = /^\/(embed|shorts|live)\/([^/]+)/.exec(u.pathname);
        id = m?.[2] ?? null;
      }
    }
    return id && /^[A-Za-z0-9_-]{11}$/.test(id) ? id : null;
  } catch {
    return null;
  }
}

export const tagNameSchema = z.string().trim().min(1).max(LIMITS.tagNameMax);

/**
 * Save folder for cloud saves: a placeholder for a known folder, then a path inside it,
 * e.g. "{documents}/My Games/Starfall/saves". No ".." and no absolute paths.
 */
export const CLOUD_SAVE_ROOTS = ["{documents}", "{appdata}", "{localappdata}", "{home}", "{install}"] as const;
export const cloudSavePathSchema = z
  .string()
  .trim()
  .max(300)
  .refine((p) => CLOUD_SAVE_ROOTS.some((r) => p === r || p.startsWith(`${r}/`)), "Start with {documents}, {appdata}, {localappdata}, {home} or {install}")
  .refine((p) => !p.split(/[\\/]/).includes(".."), "\"..\" is not allowed");

/** Editable game fields. No defaults here, so a PATCH only touches what it sends. */
export const gameFieldsSchema = z.object({
  title: z.string().trim().min(1).max(LIMITS.titleMax),
  shortDescription: z.string().trim().max(LIMITS.shortDescriptionMax),
  descriptionMd: z.string().max(LIMITS.descriptionMax),
  genre: z.enum(GENRES).nullable(),
  ageRating: z.enum(AGE_RATINGS),
  platforms: z.array(z.enum(PLATFORMS)).max(PLATFORMS.length),
  languages: z.array(z.string().trim().min(1).max(40)).max(50),
  sysReq: sysReqSchema.nullable(),
  websiteUrl: httpsUrl.nullable(),
  discordUrl: httpsUrl.nullable(),
  sourceUrl: httpsUrl.nullable(),
  trailerUrl: youtubeId.nullable(),
  tags: z.array(tagNameSchema).max(LIMITS.tagsMax),
  /** ISO date / ms timestamp, or null for "release as soon as it is published". */
  releaseAt: z.coerce.date().nullable(),
  cloudSavePath: cloudSavePathSchema.nullable(),
});
export const gameCreateSchema = gameFieldsSchema.partial().required({ title: true });
export const gameUpdateSchema = gameFieldsSchema
  .partial()
  .refine((v) => Object.keys(v).length > 0, "Nothing to update");
export type GameCreateInput = z.infer<typeof gameCreateSchema>;
export type GameUpdateInput = z.infer<typeof gameUpdateSchema>;

// ---------- creator ----------
export const githubInspectBody = z.object({ url: z.string().trim().min(1).max(500) });

export const versionAssetInput = z.object({
  fileName: z.string().min(1).max(255),
  os: z.enum(PLATFORMS),
  /** Relative path of the file to start inside an extracted archive. */
  launchExecutable: z
    .string()
    .trim()
    .max(300)
    .refine((p) => !p.startsWith("/") && !p.includes("..") && !/^[A-Za-z]:/.test(p), "Use a path inside the game folder")
    .nullable()
    .optional(),
});

export const versionCreateBody = z
  .object({
    url: z.string().trim().min(1).max(500),
    assets: z.array(versionAssetInput).min(1).max(PLATFORMS.length),
    patchNotesMd: z.string().max(LIMITS.patchNotesMax).default(""),
  })
  .refine((v) => new Set(v.assets.map((a) => a.os)).size === v.assets.length, "Pick at most one file per platform");
export type VersionCreateInput = z.infer<typeof versionCreateBody>;

export const versionPatchBody = z.object({
  patchNotesMd: z.string().max(LIMITS.patchNotesMax).optional(),
  assets: z
    .array(z.object({ os: z.enum(PLATFORMS), launchExecutable: versionAssetInput.shape.launchExecutable }))
    .max(PLATFORMS.length)
    .optional(),
});

export const mediaOrderBody = z.object({ ids: z.array(z.string().min(1).max(64)).min(1).max(LIMITS.screenshotsMax) });

export const UPLOAD_IMAGE_TYPES = ["image/png", "image/jpeg", "image/webp", "image/gif"] as const;
export const UPLOAD_MAX_BYTES = 3 * 1024 * 1024;

export const newsBody = z.object({
  title: z.string().trim().min(1).max(LIMITS.newsTitleMax),
  bodyMd: z.string().trim().min(1).max(LIMITS.newsBodyMax),
});

// ---------- library ----------
export const libraryPatchSchema = z
  .object({
    favorite: z.boolean().optional(),
    hidden: z.boolean().optional(),
    autoUpdate: z.enum(AUTO_UPDATE_MODES).optional(),
  })
  .refine((v) => Object.keys(v).length > 0, "Nothing to update");

export const playSessionInput = z
  .object({
    /** Client-generated id so re-sending after a network error doesn't double count. */
    id: z.string().min(8).max(64).regex(/^[A-Za-z0-9_-]+$/),
    gameId: z.string().min(1).max(64),
    startedAt: z.number().int().positive(),
    endedAt: z.number().int().positive(),
  })
  .refine((s) => s.endedAt >= s.startedAt, "endedAt must be after startedAt");
export const playtimeBody = z.object({ sessions: z.array(playSessionInput).min(1).max(50) });

export const updatesBody = z.object({
  installed: z.array(z.object({ gameId: z.string().min(1).max(64), versionId: z.string().min(1).max(64) })).max(500),
});

export const collectionBody = z.object({
  name: z.string().trim().min(1).max(LIMITS.collectionNameMax),
  description: z.string().trim().max(500).optional(),
  isPublic: z.boolean().optional(),
});
export const collectionGamesBody = z.object({ gameIds: z.array(z.string().min(1).max(64)).max(1000) });

export const presenceBody = z.object({ gameId: z.string().min(1).max(64).nullable() });

// ---------- community ----------
export const reviewBody = z.object({
  isPositive: z.boolean(),
  body: z.string().trim().min(10, "Write at least 10 characters").max(LIMITS.reviewMax),
});
export const reviewVoteBody = z.object({ helpful: z.boolean().nullable() });
export const reviewReplyBody = z.object({ body: z.string().trim().min(1).max(4000) });

export const profilePatchBody = z
  .object({
    displayName: z.string().trim().min(1).max(LIMITS.displayNameMax).optional(),
    bio: z.string().trim().max(LIMITS.bioMax).optional(),
  })
  .refine((v) => Object.keys(v).length > 0, "Nothing to update");
export const showcaseBody = z.object({ gameIds: z.array(z.string().min(1).max(64)).max(6) });
export const friendRequestBody = z.object({ username: z.string().trim().min(1).max(60) });

export const reportBody = z.object({
  targetType: z.enum(REPORT_TARGETS),
  targetId: z.string().min(1).max(64),
  reason: z.enum(REPORT_REASONS),
  details: z.string().trim().max(LIMITS.reportDetailsMax).default(""),
});

// ---------- devices & remote install ----------
export const deviceBody = z.object({
  /** Existing id from an earlier registration (kept in local storage). */
  id: z.string().min(1).max(64).optional(),
  name: z.string().trim().min(1).max(60),
  platform: z.enum(PLATFORMS),
});
export const remoteInstallBody = z.object({ deviceId: z.string().min(1).max(64), gameId: z.string().min(1).max(120) });
export const remoteInstallPatch = z.object({ status: z.enum(["started", "done", "failed", "cancelled"]) });

// ---------- chat ----------
export const chatMessageBody = z.object({ body: z.string().trim().min(1).max(2000) });

// ---------- achievements ----------
export const achievementApiName = z.string().trim().min(1).max(64).regex(/^[A-Za-z0-9_.-]+$/, "Letters, numbers, _ . - only");
export const achievementsBody = z.object({
  achievements: z
    .array(
      z.object({
        apiName: achievementApiName,
        name: z.string().trim().min(1).max(80),
        description: z.string().trim().max(300).default(""),
        hidden: z.boolean().default(false),
      }),
    )
    .max(200)
    .refine((a) => new Set(a.map((x) => x.apiName)).size === a.length, "Each achievement needs a unique API name"),
});

/** Largest cloud save (zipped) we accept. */
export const CLOUD_SAVE_MAX_BYTES = 4 * 1024 * 1024;
