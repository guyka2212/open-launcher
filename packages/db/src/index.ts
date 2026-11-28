import { drizzle } from "drizzle-orm/libsql";
import type { Client } from "@libsql/client";
import * as schema from "./schema";

export { schema };
export * from "./schema";

export function createDb(client: Client) {
  return drizzle(client, { schema });
}
export type Db = ReturnType<typeof createDb>;
