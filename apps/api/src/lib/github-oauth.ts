import { ApiError } from "./errors";

export interface GithubProfile {
  id: number;
  login: string;
  name: string | null;
  avatarUrl: string | null;
  bio: string | null;
}

export interface GithubOAuth {
  authorizeUrl(p: { clientId: string; redirectUri: string; state: string }): string;
  exchangeCode(p: { clientId: string; clientSecret: string; code: string; redirectUri: string }): Promise<string>;
  getProfile(accessToken: string): Promise<GithubProfile>;
}

const UA = "OpenLauncher-API";

export const githubOAuth: GithubOAuth = {
  authorizeUrl({ clientId, redirectUri, state }) {
    const u = new URL("https://github.com/login/oauth/authorize");
    u.searchParams.set("client_id", clientId);
    u.searchParams.set("redirect_uri", redirectUri);
    u.searchParams.set("state", state);
    u.searchParams.set("scope", "read:user");
    u.searchParams.set("allow_signup", "true");
    return u.toString();
  },

  async exchangeCode({ clientId, clientSecret, code, redirectUri }) {
    const res = await fetch("https://github.com/login/oauth/access_token", {
      method: "POST",
      headers: { Accept: "application/json", "Content-Type": "application/json", "User-Agent": UA },
      body: JSON.stringify({ client_id: clientId, client_secret: clientSecret, code, redirect_uri: redirectUri }),
    });
    const body = (await res.json().catch(() => ({}))) as { access_token?: string; error_description?: string };
    if (!res.ok || !body.access_token) {
      throw new ApiError(502, "github_oauth_failed", body.error_description ?? "GitHub login failed");
    }
    return body.access_token;
  },

  async getProfile(accessToken) {
    const res = await fetch("https://api.github.com/user", {
      headers: {
        Authorization: `Bearer ${accessToken}`,
        Accept: "application/vnd.github+json",
        "User-Agent": UA,
        "X-GitHub-Api-Version": "2022-11-28",
      },
    });
    if (!res.ok) throw new ApiError(502, "github_profile_failed", "Could not read your GitHub profile");
    const u = (await res.json()) as { id: number; login: string; name: string | null; avatar_url: string | null; bio: string | null };
    return { id: u.id, login: u.login, name: u.name, avatarUrl: u.avatar_url, bio: u.bio };
  },
};
