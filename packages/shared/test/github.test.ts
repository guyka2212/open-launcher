import { describe, expect, it } from "vitest";
import { detectAsset, parseGithubReleaseUrl, parseSha256Digest } from "../src/github";
import { extractYoutubeId } from "../src/schemas";
import { slugify } from "../src/slug";

describe("parseGithubReleaseUrl", () => {
  it("parses a tagged release", () => {
    expect(parseGithubReleaseUrl("https://github.com/acme/space-game/releases/tag/v1.0.0")).toEqual({
      ok: true,
      owner: "acme",
      repo: "space-game",
      tag: "v1.0.0",
    });
  });

  it("parses latest, with trailing slash and query", () => {
    expect(parseGithubReleaseUrl("https://github.com/acme/game/releases/latest/?x=1#top")).toEqual({
      ok: true,
      owner: "acme",
      repo: "game",
      tag: null,
    });
  });

  it("keeps slashes and decodes tags", () => {
    const r = parseGithubReleaseUrl("https://github.com/a/b/releases/tag/release%2F2.0");
    expect(r).toMatchObject({ ok: true, tag: "release/2.0" });
    const r2 = parseGithubReleaseUrl("https://github.com/a/b/releases/tag/release/2.0");
    expect(r2).toMatchObject({ ok: true, tag: "release/2.0" });
  });

  it.each([
    ["not a url", "not-a-url"],
    ["other host", "https://gitlab.com/a/b/releases/tag/v1"],
    ["lookalike host", "https://github.com.evil.io/a/b/releases/tag/v1"],
    ["repo root", "https://github.com/a/b"],
    ["releases list", "https://github.com/a/b/releases"],
    ["tag without name", "https://github.com/a/b/releases/tag/"],
    ["download link", "https://github.com/a/b/releases/download/v1/file.zip"],
    ["bad owner", "https://github.com/a$b/c/releases/latest"],
    ["javascript scheme", "javascript:alert(1)"],
  ])("rejects %s", (_name, url) => {
    expect(parseGithubReleaseUrl(url).ok).toBe(false);
  });
});

describe("detectAsset", () => {
  it.each([
    ["Game-Setup.exe", "windows", "exe"],
    ["game.msi", "windows", "msi"],
    ["game-windows.zip", "windows", "zip"],
    ["game_win64.zip", "windows", "zip"],
    ["Game.AppImage", "linux", "appimage"],
    ["game-linux.zip", "linux", "zip"],
    ["game-1.0.tar.gz", "linux", "tar.gz"],
    ["Game.dmg", "macos", "dmg"],
    ["game-macos.zip", "macos", "zip"],
    ["game-darwin-arm64.tar.gz", "macos", "tar.gz"],
    ["game.apk", "android", "apk"],
    ["Open.Launcher_universal.app.tar.gz", "macos", "tar.gz"],
    ["Game.app.zip", "macos", "zip"],
  ])("%s -> %s", (file, os, archive) => {
    expect(detectAsset(file)).toEqual({ os, archiveType: archive });
  });

  it("returns null for unknown files", () => {
    expect(detectAsset("source.zip")).toEqual({ os: null, archiveType: "zip" });
    expect(detectAsset("checksums.txt")).toEqual({ os: null, archiveType: "raw" });
    // "darwinia" must not match "darwin"
    expect(detectAsset("darwinia.zip").os).toBeNull();
  });
});

describe("parseSha256Digest", () => {
  it("reads GitHub digests", () => {
    const hex = "a".repeat(64);
    expect(parseSha256Digest(`sha256:${hex.toUpperCase()}`)).toBe(hex);
    expect(parseSha256Digest(null)).toBeNull();
    expect(parseSha256Digest("md5:abc")).toBeNull();
  });
});

describe("extractYoutubeId / slugify", () => {
  it("handles youtube links", () => {
    expect(extractYoutubeId("https://www.youtube.com/watch?v=dQw4w9WgXcQ")).toBe("dQw4w9WgXcQ");
    expect(extractYoutubeId("https://youtu.be/dQw4w9WgXcQ")).toBe("dQw4w9WgXcQ");
    expect(extractYoutubeId("https://youtube.com/embed/dQw4w9WgXcQ")).toBe("dQw4w9WgXcQ");
    expect(extractYoutubeId("https://evil.com/watch?v=dQw4w9WgXcQ")).toBeNull();
  });
  it("slugifies", () => {
    expect(slugify("  Hello, Wörld!  ")).toBe("hello-world");
    expect(slugify("!!!")).toBe("game");
  });
});
