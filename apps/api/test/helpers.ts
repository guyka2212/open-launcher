import { createClient, type Client } from "@libsql/client";
import { migrate } from "@open-launcher/db/orm";
import { createDb, type Db } from "@open-launcher/db";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { createApp } from "../src/app";
import type { GithubOAuth, GithubProfile } from "../src/lib/github-oauth";
import type { GithubRelease, GithubReleases } from "../src/lib/github-releases";
import { ApiError } from "../src/lib/errors";
import { pkceS256, randomToken } from "../src/lib/crypto";

export const TEST_ENV = {
  TURSO_DATABASE_URL: "file:test",
  JWT_SECRET: "test-secret-test-secret-test-secret-123",
  GITHUB_CLIENT_ID: "cid",
  GITHUB_CLIENT_SECRET: "csecret",
  PUBLIC_API_URL: "http://127.0.0.1:8787",
  ALLOWED_ORIGINS: "tauri://localhost",
};

export interface TestCtx {
  app: ReturnType<typeof createApp>;
  db: Db;
  client: Client;
  clock: { now: number };
  github: { profile: GithubProfile; failExchange: boolean };
  /** Fake GitHub releases, keyed "owner/repo@tag" (or "owner/repo@latest"). */
  releases: Map<string, GithubRelease>;
  request: (path: string, init?: RequestInit & { ip?: string }) => Promise<Response>;
}

export async function setup(): Promise<TestCtx> {
  // A file DB (not :memory:) so libsql transactions see the same database.
  const dir = mkdtempSync(join(tmpdir(), "ol-api-"));
  const client = createClient({ url: pathToFileURL(join(dir, "test.db")).toString() });
  const db = createDb(client);
  await migrate(db, { migrationsFolder: resolve(__dirname, "../../../packages/db/migrations") });

  const clock = { now: Date.UTC(2026, 10, 1, 12) };
  const github = {
    profile: { id: 42, login: "Octo-Cat", name: "Octo Cat", avatarUrl: "https://avatars.example/42", bio: "hi" },
    failExchange: false,
  };
  const fakeGithub: GithubOAuth = {
    authorizeUrl: ({ state, redirectUri }) =>
      `https://github.test/authorize?state=${encodeURIComponent(state)}&redirect_uri=${encodeURIComponent(redirectUri)}`,
    exchangeCode: async ({ code }) => {
      if (github.failExchange || code !== "gh-code") throw new Error("bad code");
      return "gh-access-token";
    },
    getProfile: async () => github.profile,
  };

  const releases = new Map<string, GithubRelease>();
  const fakeReleases: GithubReleases = {
    getRelease: async ({ owner, repo, tag }) => {
      const r = releases.get(`${owner}/${repo}@${tag ?? "latest"}`);
      if (!r) throw new ApiError(404, "release_not_found", "Release not found");
      return r;
    },
  };

  const app = createApp({ db: () => db, github: fakeGithub, releases: fakeReleases, now: () => clock.now });
  const request = (path: string, init: RequestInit & { ip?: string } = {}) => {
    const headers = new Headers(init.headers);
    headers.set("cf-connecting-ip", init.ip ?? "203.0.113.1");
    if (init.body && !headers.has("content-type")) headers.set("content-type", "application/json");
    return Promise.resolve(app.request(path, { ...init, headers }, TEST_ENV));
  };
  return { app, db, client, clock, github, releases, request };
}

/** Runs the whole desktop login flow and returns the token pair. */
export async function login(t: TestCtx, opts: { ip?: string } = {}) {
  const verifier = randomToken(48);
  const challenge = await pkceS256(verifier);
  const start = await t.request(`/v1/auth/github/start?code_challenge=${challenge}&redirect_port=53682`, opts);
  if (start.status !== 302) throw new Error(`start failed: ${start.status} ${await start.text()}`);
  const state = new URL(start.headers.get("location")!).searchParams.get("state")!;

  const cb = await t.request(`/v1/auth/github/callback?state=${state}&code=gh-code`, opts);
  const back = new URL(cb.headers.get("location")!);
  const code = back.searchParams.get("code");
  if (!code) throw new Error(`callback failed: ${back}`);

  const tok = await t.request("/v1/auth/token", {
    ...opts,
    method: "POST",
    body: JSON.stringify({ code, code_verifier: verifier }),
  });
  if (tok.status !== 200) throw new Error(`token failed: ${tok.status} ${await tok.text()}`);
  return (await tok.json()) as {
    access_token: string;
    refresh_token: string;
    access_expires_at: number;
    refresh_expires_at: number;
  };
}

export const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });
