import { createMiddleware } from "hono/factory";
import { lt, sql } from "@open-launcher/db/orm";
import { rateLimits } from "@open-launcher/db";
import type { AppEnv } from "../env";
import { ApiError } from "../lib/errors";
import { clientIp } from "../lib/request";
import { runInBackground } from "../lib/background";

export interface RateLimitRule {
  bucket: string;
  limit: number;
  windowSeconds: number;
  /** "ip" (default) or "user" (requires auth middleware first). */
  by?: "ip" | "user";
}

export const RATE_LIMITS = {
  login: { bucket: "login", limit: 10, windowSeconds: 60 },
  token: { bucket: "token", limit: 20, windowSeconds: 60 },
  upload: { bucket: "upload", limit: 30, windowSeconds: 3600, by: "user" },
  review: { bucket: "review", limit: 5, windowSeconds: 3600, by: "user" },
  report: { bucket: "report", limit: 10, windowSeconds: 3600, by: "user" },
  githubInspect: { bucket: "gh-inspect", limit: 30, windowSeconds: 3600, by: "user" },
} as const satisfies Record<string, RateLimitRule>;

/** Fixed-window counter stored in the database (one upsert per request). */
export const rateLimit = (rule: RateLimitRule) =>
  createMiddleware<AppEnv>(async (c, next) => {
    const db = c.get("db");
    const nowMs = c.get("deps").now();
    const windowMs = rule.windowSeconds * 1000;
    const windowStart = Math.floor(nowMs / windowMs) * windowMs;
    const who = rule.by === "user" ? `u:${c.get("user").id}` : `ip:${clientIp(c)}`;
    const key = `${rule.bucket}:${who}`;

    const [row] = await db
      .insert(rateLimits)
      .values({ key, windowStart, count: 1 })
      .onConflictDoUpdate({
        target: [rateLimits.key, rateLimits.windowStart],
        set: { count: sql`${rateLimits.count} + 1` },
      })
      .returning({ count: rateLimits.count });

    // Occasionally drop windows older than a day.
    if (Math.random() < 0.01) {
      const cleanup = db
        .delete(rateLimits)
        .where(lt(rateLimits.windowStart, nowMs - 86_400_000))
        .then(() => undefined, (e) => console.error("rate limit cleanup failed", e));
      runInBackground(c, cleanup);
    }

    if ((row?.count ?? 0) > rule.limit) {
      const retryAfter = Math.ceil((windowStart + windowMs - nowMs) / 1000);
      throw new ApiError(429, "rate_limited", "Too many requests, try again soon", undefined, {
        "Retry-After": String(retryAfter),
      });
    }
    await next();
  });
