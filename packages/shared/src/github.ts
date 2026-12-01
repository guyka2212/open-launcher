import type { ArchiveType, Platform } from "./constants";

export type ParsedReleaseUrl =
  | { ok: true; owner: string; repo: string; tag: string | null /* null = latest */ }
  | { ok: false; error: string };

const NAME_RE = /^[A-Za-z0-9_.-]{1,100}$/;

/**
 * Accepts:
 *   https://github.com/owner/repo/releases/tag/v1.0.0
 *   https://github.com/owner/repo/releases/latest
 * (with or without trailing slash, query string or fragment).
 */
export function parseGithubReleaseUrl(input: string): ParsedReleaseUrl {
  let url: URL;
  try {
    url = new URL(input.trim());
  } catch {
    return { ok: false, error: "That is not a valid URL." };
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") {
    return { ok: false, error: "The link must start with https://." };
  }
  const host = url.hostname.toLowerCase();
  if (host !== "github.com" && host !== "www.github.com") {
    return { ok: false, error: "The link must point to github.com." };
  }
  const parts = url.pathname.split("/").filter(Boolean).map(decodeURIComponent);
  const [owner, repo, releases, kind, ...rest] = parts;
  if (!owner || !repo || releases !== "releases") {
    return {
      ok: false,
      error: "Use a release link like https://github.com/owner/repo/releases/tag/v1.0.0",
    };
  }
  if (!NAME_RE.test(owner) || !NAME_RE.test(repo)) {
    return { ok: false, error: "The owner or repository name is not valid." };
  }
  if (kind === "latest" && rest.length === 0) {
    return { ok: true, owner, repo, tag: null };
  }
  if (kind === "tag" && rest.length > 0) {
    const tag = rest.join("/");
    if (tag.length > 200) return { ok: false, error: "The release tag is too long." };
    return { ok: true, owner, repo, tag };
  }
  return {
    ok: false,
    error: "Use a specific release (/releases/tag/<tag>) or the latest release (/releases/latest).",
  };
}

export interface DetectedAsset {
  os: Platform | null;
  archiveType: ArchiveType;
}

/** Guess which OS a release asset is for, from its file name. */
export function detectAsset(fileName: string): DetectedAsset {
  const n = fileName.toLowerCase();
  const archiveType = detectArchiveType(n);

  if (n.endsWith(".exe") || n.endsWith(".msi")) return { os: "windows", archiveType };
  if (n.endsWith(".appimage") || n.endsWith(".deb") || n.endsWith(".rpm")) return { os: "linux", archiveType };
  if (n.endsWith(".dmg") || n.endsWith(".pkg")) return { os: "macos", archiveType };
  if (n.endsWith(".apk")) return { os: "android", archiveType };

  const base = n.replace(/\.(zip|tar\.gz|tgz|tar\.xz|7z)$/, "");
  const has = (...words: string[]) => words.some((w) => new RegExp(`(^|[-_. ])${w}([-_. ]|$)`).test(base));

  // A zipped macOS app bundle: "Game.app.zip", "Game_universal.app.tar.gz".
  if (/\.app$/.test(base) || has("universal")) return { os: "macos", archiveType };
  if (has("windows", "win", "win64", "win32", "x86_64-pc-windows-msvc")) return { os: "windows", archiveType };
  if (has("macos", "mac", "osx", "darwin", "apple")) return { os: "macos", archiveType };
  if (has("linux", "x86_64-linux", "linux64")) return { os: "linux", archiveType };
  if (has("android")) return { os: "android", archiveType };

  // A bare .tar.gz is most often a Linux build.
  if (archiveType === "tar.gz") return { os: "linux", archiveType };
  return { os: null, archiveType };
}

function detectArchiveType(n: string): ArchiveType {
  if (n.endsWith(".zip")) return "zip";
  if (n.endsWith(".tar.gz") || n.endsWith(".tgz")) return "tar.gz";
  if (n.endsWith(".exe")) return "exe";
  if (n.endsWith(".msi")) return "msi";
  if (n.endsWith(".appimage")) return "appimage";
  if (n.endsWith(".dmg")) return "dmg";
  if (n.endsWith(".apk")) return "apk";
  return "raw";
}

/** Extracts the 64-char hex from GitHub's asset `digest` field ("sha256:abc…"). */
export function parseSha256Digest(digest: string | null | undefined): string | null {
  if (!digest) return null;
  const m = /^sha256:([a-f0-9]{64})$/i.exec(digest.trim());
  return m ? m[1]!.toLowerCase() : null;
}
