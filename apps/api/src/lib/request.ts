import type { Context } from "hono";

/** Client IP: Cloudflare's header in production, falls back for local dev and tests. */
export function clientIp(c: Context): string {
  return (
    c.req.header("cf-connecting-ip") ??
    c.req.header("x-forwarded-for")?.split(",")[0]?.trim() ??
    "local"
  );
}
