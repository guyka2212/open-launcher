/**
 * Vercel entry (Node.js function). Same app as the Workers entry (src/index.ts);
 * configuration comes from process.env instead of Worker bindings.
 * Bundled into .vercel/output by scripts/build-vercel.mjs.
 */
import { getRequestListener } from "@hono/node-server";
import { createClient } from "@libsql/client/web";
import { createDb } from "@open-launcher/db";
import { createApp } from "./app";
import { githubOAuth } from "./lib/github-oauth";
import { githubReleases } from "./lib/github-releases";

const app = createApp({
  db: (env) => createDb(createClient({ url: env.TURSO_DATABASE_URL, authToken: env.TURSO_AUTH_TOKEN })),
  github: githubOAuth,
  releases: githubReleases,
  now: () => Date.now(),
});

const env: Record<string, unknown> = { ...process.env };

export default getRequestListener((request) => app.fetch(request, env));
