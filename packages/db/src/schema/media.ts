import { blob, index, integer, sqliteTable, text } from "drizzle-orm/sqlite-core";
import { createdAt } from "./_helpers";
import { users } from "./users";

/**
 * Uploaded image bytes (covers, headers, screenshots, avatars).
 * Served by GET /v1/media/:key with long-lived caching; keys are random and never reused.
 */
export const mediaBlobs = sqliteTable(
  "media_blobs",
  {
    key: text("key").primaryKey(),
    ownerId: text("owner_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    contentType: text("content_type").notNull(),
    sizeBytes: integer("size_bytes").notNull(),
    data: blob("data", { mode: "buffer" }).notNull(),
    createdAt: createdAt(),
  },
  (t) => [index("media_blobs_owner_idx").on(t.ownerId)],
);
