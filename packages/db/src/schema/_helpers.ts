import { sql } from "drizzle-orm";
import { integer } from "drizzle-orm/sqlite-core";

/** Unix-ms timestamp column exposed as a JS Date. */
export const ts = (name: string) => integer(name, { mode: "timestamp_ms" });

/** Unix-ms timestamp that defaults to "now". */
export const createdAt = (name = "created_at") =>
  ts(name)
    .notNull()
    .default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`);

export const bool = (name: string) => integer(name, { mode: "boolean" });
