import { Hono } from "hono";
import { z } from "zod";
import { eq } from "@open-launcher/db/orm";
import { mediaBlobs } from "@open-launcher/db";
import type { AppEnv } from "../env";
import { notFound } from "../lib/errors";
import { validate } from "../lib/validate";

/** Serves uploaded images. Keys are random and never reused, so responses cache forever. */
export const mediaRoutes = new Hono<AppEnv>().get(
  "/:key",
  validate("param", z.object({ key: z.string().regex(/^[0-9a-z]{20,64}$/) })),
  async (c) => {
    const [m] = await c
      .get("db")
      .select({ contentType: mediaBlobs.contentType, data: mediaBlobs.data })
      .from(mediaBlobs)
      .where(eq(mediaBlobs.key, c.req.valid("param").key))
      .limit(1);
    if (!m) throw notFound("Image not found");
    const bytes = new Uint8Array(m.data);
    return c.body(bytes, 200, {
      "Content-Type": m.contentType,
      "Content-Length": String(bytes.byteLength),
      "Cache-Control": "public, max-age=31536000, immutable",
      "Content-Security-Policy": "default-src 'none'",
      "Cross-Origin-Resource-Policy": "cross-origin",
    });
  },
);
