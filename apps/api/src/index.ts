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

export default app;
