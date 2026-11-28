import { z } from "zod";
import { AGE_RATINGS, AUTO_UPDATE_MODES, GENRES, LIMITS, PLATFORMS } from "./constants";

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

export const gameFieldsSchema = z.object({
  title: z.string().trim().min(1).max(LIMITS.titleMax),
  shortDescription: z.string().trim().max(LIMITS.shortDescriptionMax).default(""),
  descriptionMd: z.string().max(LIMITS.descriptionMax).default(""),
  genre: z.enum(GENRES).optional(),
  ageRating: z.enum(AGE_RATINGS).default("everyone"),
  platforms: z.array(z.enum(PLATFORMS)).max(PLATFORMS.length).default([]),
  languages: z.array(z.string().trim().min(1).max(40)).max(50).default([]),
  sysReq: sysReqSchema.optional(),
  websiteUrl: httpsUrl.nullable().optional(),
  discordUrl: httpsUrl.nullable().optional(),
  sourceUrl: httpsUrl.nullable().optional(),
  trailerUrl: youtubeId.nullable().optional(),
  tags: z.array(tagNameSchema).max(LIMITS.tagsMax).default([]),
  /** ISO date string or null for "release now when published". */
  releaseAt: z.coerce.date().nullable().optional(),
});
export const gameCreateSchema = gameFieldsSchema;
export const gameUpdateSchema = gameFieldsSchema.partial();
export type GameCreateInput = z.infer<typeof gameCreateSchema>;

// ---------- library ----------
export const libraryPatchSchema = z
  .object({
    favorite: z.boolean().optional(),
    hidden: z.boolean().optional(),
    autoUpdate: z.enum(AUTO_UPDATE_MODES).optional(),
  })
  .refine((v) => Object.keys(v).length > 0, "Nothing to update");
