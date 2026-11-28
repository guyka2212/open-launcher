import { config } from "dotenv";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

/**
 * Migrations and the seed read the API's env file so the Turso secrets live in one place:
 * apps/api/.dev.vars (Wrangler's local secret file, git-ignored).
 */
export function loadDbEnv(): { url: string; authToken: string | undefined } {
  const here = dirname(fileURLToPath(import.meta.url));
  config({ path: resolve(here, "../../../apps/api/.dev.vars"), quiet: true });
  const url = process.env.TURSO_DATABASE_URL;
  if (!url) {
    throw new Error("TURSO_DATABASE_URL is not set. Copy apps/api/.dev.vars.example to apps/api/.dev.vars.");
  }
  return { url, authToken: process.env.TURSO_AUTH_TOKEN || undefined };
}
