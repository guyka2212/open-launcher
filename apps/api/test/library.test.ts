import { beforeEach, describe, expect, it } from "vitest";
import type { CollectionView, LibraryItem, PublicCollection, UpdateInfo } from "@open-launcher/shared";
import { bearer, login, setup, type TestCtx } from "./helpers";
import { makeGame, makeUser } from "./fixtures";

let t: TestCtx;
let auth: Record<string, string>;
let game: { id: string; slug: string; versionId: string };
let upcoming: { id: string };

const api = async <T>(path: string, init: RequestInit = {}, headers = auth): Promise<[number, T]> => {
  const res = await t.request(path, { ...init, headers: { ...headers, ...(init.headers as Record<string, string>) } });
  return [res.status, (await res.json()) as T];
};
const json = (method: string, body: unknown): RequestInit => ({ method, body: JSON.stringify(body) });

beforeEach(async () => {
  t = await setup();
  const dev = await makeUser(t.db, "devco");
  game = await makeGame(t.db, t.clock.now, { title: "Star Racer", ownerId: dev, platforms: ["windows", "linux"] });
  upcoming = await makeGame(t.db, t.clock.now, { title: "Future Quest", ownerId: dev, releaseInDays: 3 });
  auth = bearer((await login(t)).access_token);
});

describe("library", () => {
  it("adds, lists, updates and removes games", async () => {
    expect((await api(`/v1/library/${game.slug}`, { method: "PUT" }))[0]).toBe(200);
    const [, lib] = await api<LibraryItem[]>("/v1/library");
    expect(lib).toHaveLength(1);
    expect(lib[0]!.title).toBe("Star Racer");
    expect(lib[0]!.currentVersion?.id).toBe(game.versionId);
    expect(lib[0]!.available).toBe(true);

    await api(`/v1/library/${game.id}`, json("PATCH", { favorite: true, autoUpdate: "ask" }));
    const [, lib2] = await api<LibraryItem[]>("/v1/library");
    expect(lib2[0]!.favorite).toBe(true);
    expect(lib2[0]!.autoUpdate).toBe("ask");

    await api(`/v1/library/${game.id}`, { method: "DELETE" });
    expect((await api<LibraryItem[]>("/v1/library"))[1]).toEqual([]);
  });

  it("won't add unreleased games", async () => {
    expect((await api(`/v1/library/${upcoming.id}`, { method: "PUT" }))[0]).toBe(403);
  });

  it("records play time once per session", async () => {
    await api(`/v1/library/${game.id}`, { method: "PUT" });
    const session = { id: "sess-12345678", gameId: game.id, startedAt: t.clock.now - 90 * 60_000, endedAt: t.clock.now - 30 * 60_000 };
    expect((await api<{ recorded: number }>("/v1/library/playtime", json("POST", { sessions: [session] })))[1].recorded).toBe(1);
    expect((await api<{ recorded: number }>("/v1/library/playtime", json("POST", { sessions: [session] })))[1].recorded).toBe(0);
    const [, lib] = await api<LibraryItem[]>("/v1/library");
    expect(lib[0]!.playtimeMinutes).toBe(60);
    expect(lib[0]!.lastPlayedAt).toBe(session.endedAt);
  });

  it("ignores play time for games not in the library", async () => {
    const session = { id: "sess-abcdefgh", gameId: game.id, startedAt: t.clock.now - 60_000, endedAt: t.clock.now };
    expect((await api<{ recorded: number }>("/v1/library/playtime", json("POST", { sessions: [session] })))[1].recorded).toBe(0);
  });

  it("reports available updates", async () => {
    const [, none] = await api<UpdateInfo[]>("/v1/library/updates", json("POST", { installed: [{ gameId: game.id, versionId: game.versionId }] }));
    expect(none).toEqual([]);
    const [, some] = await api<UpdateInfo[]>("/v1/library/updates", json("POST", { installed: [{ gameId: game.id, versionId: "old" }] }));
    expect(some.map((u) => u.versionId)).toEqual([game.versionId]);
  });

  it("sets presence", async () => {
    expect((await api("/v1/me/presence", json("PUT", { gameId: game.id })))[0]).toBe(200);
  });
});

describe("collections", () => {
  it("creates, fills, shares and copies a collection", async () => {
    await api(`/v1/library/${game.id}`, { method: "PUT" });
    const [status, col] = await api<CollectionView>("/v1/collections", json("POST", { name: "Racing", isPublic: true }));
    expect(status).toBe(201);
    // Games not in the library are dropped.
    const [, filled] = await api<CollectionView>(`/v1/collections/${col.id}/games`, json("PUT", { gameIds: [game.id, upcoming.id] }));
    expect(filled.gameIds).toEqual([game.id]);

    const [pubStatus, pub] = await api<PublicCollection>(`/v1/c/${col.shareSlug}`, {}, {});
    expect(pubStatus).toBe(200);
    expect(pub.games.map((g) => g.title)).toEqual(["Star Racer"]);

    t.github.profile = { id: 77, login: "friend", name: null, avatarUrl: null, bio: null };
    const friend = bearer((await login(t)).access_token);
    const [copyStatus, copy] = await api<{ added: number }>(`/v1/c/${col.shareSlug}/copy`, { method: "POST" }, friend);
    expect(copyStatus).toBe(201);
    expect(copy.added).toBe(1);
    const [, friendLib] = await api<LibraryItem[]>("/v1/library", {}, friend);
    expect(friendLib.map((g) => g.title)).toEqual(["Star Racer"]);
  });

  it("hides private collections", async () => {
    const [, col] = await api<CollectionView>("/v1/collections", json("POST", { name: "Secret" }));
    expect((await api(`/v1/c/${col.shareSlug}`, {}, {}))[0]).toBe(404);
  });
});
