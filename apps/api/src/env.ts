import { z } from "zod";
import type { Db } from "@open-launcher/db";
import type { GithubOAuth } from "./lib/github-oauth";
import type { GithubReleases } from "./lib/github-releases";

export const envSchema = z.object({
  TURSO_DATABASE_URL: z.string().min(1),
  TURSO_AUTH_TOKEN: z.string().optional(),
  JWT_SECRET: z.string().min(32, "JWT_SECRET must be at least 32 characters"),
  GITHUB_CLIENT_ID: z.string().min(1),
  GITHUB_CLIENT_SECRET: z.string().min(1),
  GITHUB_API_TOKEN: z.string().optional(),
  PUBLIC_API_URL: z.string().url(),
  ALLOWED_ORIGINS: z.string().default(""),
  /** Comma-separated GitHub logins that become admins when they sign in. */
  ADMIN_GITHUB_LOGINS: z.string().default(""),
});
export type Env = z.infer<typeof envSchema>;

export interface AuthUser {
  id: string;
  username: string;
  role: "user" | "admin";
}

/** Things the app needs that tests replace. */
export interface Deps {
  db: (env: Env) => Db;
  github: GithubOAuth;
  releases: GithubReleases;
  now: () => number;
}

export type AppEnv = {
  Bindings: Record<string, unknown>;
  Variables: {
    env: Env;
    db: Db;
    deps: Deps;
    user: AuthUser;
  };
};
