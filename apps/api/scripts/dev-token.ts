/**
 * Dev helper: creates a 12-hour access token for a user in the DEV database and writes it to
 * apps/desktop/.env.local (git-ignored) as VITE_DEV_ACCESS_TOKEN, so the browser preview
 * (`pnpm dev:web`) acts signed in. Restart the dev server afterwards.
 * Usage: pnpm --filter @open-launcher/api dev-token [username]
 */
import { createClient } from "@libsql/client";
import { createDb, users } from "@open-launcher/db";
import { eq } from "@open-launcher/db/orm";
import { loadDbEnv } from "@open-launcher/db/env";
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { signJwt } from "../src/lib/jwt";

const username = (process.argv[2] ?? "").toLowerCase();
const vars = Object.fromEntries(
  readFileSync(resolve(import.meta.dirname, "../.dev.vars"), "utf8")
    .split(/\r?\n/)
    .filter((l) => l.includes("=") && !l.trim().startsWith("#"))
    .map((l) => [l.slice(0, l.indexOf("=")).trim(), l.slice(l.indexOf("=") + 1).trim()]),
);
const env = loadDbEnv();
const db = createDb(createClient({ url: env.url, authToken: env.authToken }));
const [u] = username
  ? await db.select().from(users).where(eq(users.username, username)).limit(1)
  : await db.select().from(users).limit(1);
if (!u) throw new Error(`No user ${username || "(any)"} in the dev database. Sign in once with the desktop app first.`);
const iat = Math.floor(Date.now() / 1000);
const token = await signJwt({ sub: u.id, role: u.role, typ: "access", iat, exp: iat + 12 * 3600 }, vars.JWT_SECRET!);
writeFileSync(resolve(import.meta.dirname, "../../desktop/.env.local"), `VITE_DEV_ACCESS_TOKEN=${token}
`);
console.log(`Wrote a 12-hour dev token for @${u.username} to apps/desktop/.env.local. Restart pnpm dev:web.`);
