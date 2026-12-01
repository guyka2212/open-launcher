import { ApiError } from "./errors";

export interface GithubReleaseAsset {
  name: string;
  size: number;
  downloadUrl: string;
  digest: string | null;
}

export interface GithubRelease {
  id: number;
  tag: string;
  name: string;
  body: string;
  draft: boolean;
  prerelease: boolean;
  publishedAt: number | null;
  assets: GithubReleaseAsset[];
}

/**
 * How the API identifies itself to GitHub. Anonymous calls get 60/hour per IP (shared on serverless
 * hosts), so we use a token when set, else the OAuth app's client id/secret (5,000/hour).
 */
export interface GithubAuth {
  token?: string;
  clientId?: string;
  clientSecret?: string;
}

export interface GithubReleases {
  /** tag null = latest published release. */
  getRelease(p: { owner: string; repo: string; tag: string | null; auth?: GithubAuth }): Promise<GithubRelease>;
}

function authHeader(a: GithubAuth | undefined): Record<string, string> {
  if (a?.token) return { Authorization: `Bearer ${a.token}` };
  if (a?.clientId && a.clientSecret) return { Authorization: `Basic ${btoa(`${a.clientId}:${a.clientSecret}`)}` };
  return {};
}

const UA = "OpenLauncher-API";

export const githubReleases: GithubReleases = {
  async getRelease({ owner, repo, tag, auth }) {
    const path = tag === null ? "latest" : `tags/${encodeURIComponent(tag)}`;
    const res = await fetch(`https://api.github.com/repos/${owner}/${repo}/releases/${path}`, {
      headers: {
        Accept: "application/vnd.github+json",
        "User-Agent": UA,
        "X-GitHub-Api-Version": "2022-11-28",
        ...authHeader(auth),
      },
    });
    if (res.status === 404) {
      throw new ApiError(
        404,
        "release_not_found",
        "Release not found. Check the link, that the repository is public and that the release is published (not a draft).",
      );
    }
    if (res.status === 403 || res.status === 429) {
      throw new ApiError(503, "github_rate_limited", "GitHub is rate limiting us right now, try again in a few minutes");
    }
    if (!res.ok) throw new ApiError(502, "github_failed", "Could not read the release from GitHub");
    const r = (await res.json()) as {
      id: number;
      tag_name: string;
      name: string | null;
      body: string | null;
      draft: boolean;
      prerelease: boolean;
      published_at: string | null;
      assets: { name: string; size: number; browser_download_url: string; digest?: string | null; state?: string }[];
    };
    return {
      id: r.id,
      tag: r.tag_name,
      name: r.name ?? r.tag_name,
      body: r.body ?? "",
      draft: r.draft,
      prerelease: r.prerelease,
      publishedAt: r.published_at ? Date.parse(r.published_at) : null,
      assets: r.assets
        .filter((a) => (a.state ?? "uploaded") === "uploaded")
        .map((a) => ({ name: a.name, size: a.size, downloadUrl: a.browser_download_url, digest: a.digest ?? null })),
    };
  },
};
