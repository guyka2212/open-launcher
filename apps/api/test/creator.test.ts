import { beforeEach, describe, expect, it } from "vitest";
import type { CreatorGame, DownloadInfo, GameDetail, InspectResult, NotificationView } from "@open-launcher/shared";
import { bearer, login, setup, type TestCtx } from "./helpers";

let t: TestCtx;
let auth: Record<string, string>;

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);
const sha = "a".repeat(64);

const api = async <T>(path: string, init: RequestInit = {}, headers = auth): Promise<[number, T]> => {
  const res = await t.request(path, { ...init, headers: { ...headers, ...(init.headers as Record<string, string>) } });
  return [res.status, (await res.json()) as T];
};
const json = (method: string, body: unknown): RequestInit => ({ method, body: JSON.stringify(body) });

async function upload(gameId: string, type: string, bytes: Uint8Array<ArrayBuffer> = PNG) {
  const form = new FormData();
  form.set("type", type);
  form.set("file", new Blob([bytes], { type: "image/png" }), "x.png");
  form.set("width", "1920");
  form.set("height", "1080");
  const res = await t.app.request(`/v1/creator/games/${gameId}/media`, { method: "POST", body: form, headers: auth }, {
    TURSO_DATABASE_URL: "file:test",
    JWT_SECRET: "test-secret-test-secret-test-secret-123",
    GITHUB_CLIENT_ID: "cid",
    GITHUB_CLIENT_SECRET: "csecret",
    PUBLIC_API_URL: "http://127.0.0.1:8787",
  });
  return [res.status, (await res.json()) as CreatorGame] as const;
}

function addRelease(tag: string, id: number, files: string[]) {
  const rel = {
    id,
    tag,
    name: tag,
    body: "notes",
    draft: false,
    prerelease: false,
    publishedAt: t.clock.now,
    assets: files.map((name) => ({
      name,
      size: 1000,
      downloadUrl: `https://github.com/me/game/releases/download/${tag}/${name}`,
      digest: `sha256:${sha}`,
    })),
  };
  t.releases.set(`me/game@${tag}`, rel);
  t.releases.set("me/game@latest", rel);
}

beforeEach(async () => {
  t = await setup();
  auth = bearer((await login(t)).access_token);
  addRelease("v1.0.0", 1, ["game-windows.zip", "game.AppImage", "readme.txt"]);
});

async function readyGame(releaseInMs?: number) {
  const [, g] = await api<CreatorGame>("/v1/creator/games", json("POST", { title: "My Great Game", shortDescription: "Fun", tags: ["Action", "Space Pirates"] }));
  await upload(g.id, "cover");
  await upload(g.id, "header");
  for (let i = 0; i < 3; i++) await upload(g.id, "screenshot");
  await api(`/v1/creator/games/${g.id}/versions`, json("POST", {
    url: "https://github.com/me/game/releases/tag/v1.0.0",
    assets: [
      { fileName: "game-windows.zip", os: "windows", launchExecutable: "Game.exe" },
      { fileName: "game.AppImage", os: "linux" },
    ],
  }));
  if (releaseInMs) await api(`/v1/creator/games/${g.id}`, json("PATCH", { releaseAt: t.clock.now + releaseInMs }));
  return g.id;
}

describe("github inspect", () => {
  it("lists assets with OS guesses", async () => {
    const [status, r] = await api<InspectResult>("/v1/creator/github/inspect", json("POST", { url: "https://github.com/me/game/releases/latest" }));
    expect(status).toBe(200);
    expect(r.tag).toBe("v1.0.0");
    expect(r.assets.map((a) => [a.fileName, a.guessOs])).toEqual([
      ["game-windows.zip", "windows"],
      ["game.AppImage", "linux"],
      ["readme.txt", null],
    ]);
    expect(r.assets[0]!.sha256).toBe(sha);
  });

  it("rejects non-GitHub links and missing releases", async () => {
    expect((await api("/v1/creator/github/inspect", json("POST", { url: "https://gitlab.com/a/b" })))[0]).toBe(400);
    expect((await api("/v1/creator/github/inspect", json("POST", { url: "https://github.com/me/nope/releases/latest" })))[0]).toBe(404);
  });

  it("requires sign in", async () => {
    expect((await api("/v1/creator/github/inspect", json("POST", { url: "x" }), {}))[0]).toBe(401);
  });
});

describe("publish flow", () => {
  it("creates a draft that isn't public", async () => {
    const [status, g] = await api<CreatorGame>("/v1/creator/games", json("POST", { title: "My Great Game" }));
    expect(status).toBe(201);
    expect(g.status).toBe("draft");
    expect(g.slug).toBe("my-great-game");
    expect((await api(`/v1/games/${g.slug}`, {}, {}))[0]).toBe(404);
    expect(g.publishIssues.length).toBeGreaterThan(0);
  });

  it("refuses to publish until the page is complete", async () => {
    const [, g] = await api<CreatorGame>("/v1/creator/games", json("POST", { title: "Half Done" }));
    const [status, body] = await api<{ error: { code: string; details: string[] } }>(`/v1/creator/games/${g.id}/publish`, { method: "POST" });
    expect(status).toBe(422);
    expect(body.error.details).toContain("Upload a cover image");
  });

  it("publishes a complete game to the store", async () => {
    const id = await readyGame();
    const [, before] = await api<CreatorGame>(`/v1/creator/games/${id}`);
    expect(before.publishIssues).toEqual([]);
    expect(before.platforms.sort()).toEqual(["linux", "windows"]);
    expect(before.tags.sort()).toEqual(["Action", "Space Pirates"]);

    const [status, g] = await api<CreatorGame>(`/v1/creator/games/${id}/publish`, { method: "POST" });
    expect(status).toBe(200);
    expect(g.status).toBe("published");

    const [, page] = await api<GameDetail>(`/v1/games/${g.slug}`, {}, {});
    expect(page.title).toBe("My Great Game");
    expect(page.media.filter((m) => m.type === "screenshot")).toHaveLength(3);
    expect(page.currentVersion?.builds.map((b) => b.os)).toEqual(["windows", "linux"]);

    const [, dl] = await api<DownloadInfo>(`/v1/games/${id}/download?os=windows`);
    expect(dl.launchExecutable).toBe("Game.exe");
    expect(dl.sha256).toBe(sha);
  });

  it("serves uploaded images with caching", async () => {
    const id = await readyGame();
    const [, g] = await api<CreatorGame>(`/v1/creator/games/${id}`);
    const cover = g.media.find((m) => m.type === "cover")!;
    const res = await t.request(new URL(cover.url).pathname);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("image/png");
    expect(res.headers.get("cache-control")).toContain("immutable");
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(PNG);
  });

  it("rejects files that are not images", async () => {
    const [, g] = await api<CreatorGame>("/v1/creator/games", json("POST", { title: "X" }));
    const [status] = await upload(g.id, "cover", new TextEncoder().encode("<svg onload=alert(1)>"));
    expect(status).toBe(400);
  });

  it("replaces the cover instead of adding a second one", async () => {
    const [, g] = await api<CreatorGame>("/v1/creator/games", json("POST", { title: "X" }));
    await upload(g.id, "cover");
    const [, after] = await upload(g.id, "cover");
    expect(after.media.filter((m) => m.type === "cover")).toHaveLength(1);
  });

  it("needs a launch file for archives", async () => {
    const [, g] = await api<CreatorGame>("/v1/creator/games", json("POST", { title: "X" }));
    const [status] = await api(`/v1/creator/games/${g.id}/versions`, json("POST", {
      url: "https://github.com/me/game/releases/tag/v1.0.0",
      assets: [{ fileName: "game-windows.zip", os: "windows" }],
    }));
    expect(status).toBe(400);
  });

  it("locks downloads until the release date and notifies wishlisters", async () => {
    const id = await readyGame(3 * 86_400_000);
    await api(`/v1/creator/games/${id}/publish`, { method: "POST" });

    t.github.profile = { id: 7, login: "fan", name: "Fan", avatarUrl: null, bio: null };
    const fan = bearer((await login(t)).access_token);
    expect((await api(`/v1/games/${id}/wishlist`, { method: "PUT" }, fan))[0]).toBe(200);
    const [, page] = await api<GameDetail>(`/v1/games/${id}`, {}, fan);
    expect(page.isUpcoming).toBe(true);
    expect(page.viewer?.wishlisted).toBe(true);
    expect(page.wishlistCount).toBe(1);
    expect((await api(`/v1/games/${id}/download?os=windows`, {}, fan))[0]).toBe(403);

    t.clock.now += 4 * 86_400_000;
    const fanLater = bearer((await login(t)).access_token); // the old access token expired
    const [, notes] = await api<{ items: NotificationView[] }>("/v1/notifications", {}, fanLater);
    expect(notes.items.map((n) => n.type)).toEqual(["game_released"]);
    expect(notes.items[0]!.game?.title).toBe("My Great Game");
    expect((await api(`/v1/games/${id}/download?os=windows`, {}, fanLater))[0]).toBe(200);
  });

  it("only lets the owner edit", async () => {
    const id = await readyGame();
    t.github.profile = { id: 8, login: "other", name: null, avatarUrl: null, bio: null };
    const other = bearer((await login(t)).access_token);
    expect((await api(`/v1/creator/games/${id}`, json("PATCH", { title: "Hacked" }), other))[0]).toBe(403);
    expect((await api(`/v1/creator/games/${id}`, { method: "DELETE" }, other))[0]).toBe(403);
  });

  it("updates notify players who have the game", async () => {
    const id = await readyGame();
    await api(`/v1/creator/games/${id}/publish`, { method: "POST" });
    t.github.profile = { id: 9, login: "player", name: null, avatarUrl: null, bio: null };
    const player = bearer((await login(t)).access_token);
    await api(`/v1/games/${id}/download?os=linux`, {}, player);

    addRelease("v1.1.0", 2, ["game.AppImage"]);
    const [status, g] = await api<CreatorGame>(`/v1/creator/games/${id}/versions`, json("POST", {
      url: "https://github.com/me/game/releases/tag/v1.1.0",
      assets: [{ fileName: "game.AppImage", os: "linux" }],
      patchNotesMd: "Fixed bugs",
    }));
    expect(status).toBe(201);
    expect(g.versions[0]!.version).toBe("1.1.0");
    expect(g.platforms).toEqual(["linux"]);
    const [, notes] = await api<{ items: NotificationView[] }>("/v1/notifications", {}, player);
    expect(notes.items.map((n) => n.type)).toContain("game_updated");
  });

  it("rejects adding the same release twice", async () => {
    const id = await readyGame();
    const [status] = await api(`/v1/creator/games/${id}/versions`, json("POST", {
      url: "https://github.com/me/game/releases/tag/v1.0.0",
      assets: [{ fileName: "game.AppImage", os: "linux" }],
    }));
    expect(status).toBe(409);
  });

  it("limits custom tags", async () => {
    const [status] = await api("/v1/creator/games", json("POST", { title: "Tags", tags: ["a1", "a2", "a3", "a4", "a5", "a6"] }));
    expect(status).toBe(400);
  });
});
