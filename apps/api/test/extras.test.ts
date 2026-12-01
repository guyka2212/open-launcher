import { beforeEach, describe, expect, it } from "vitest";
import type { AchievementView, ChatMessage, CloudSaveInfo, Conversation, CreatorGame } from "@open-launcher/shared";
import { bearer, login, setup, type TestCtx } from "./helpers";
import { makeGame } from "./fixtures";

let t: TestCtx;
let dev: Record<string, string>;
let alice: Record<string, string>;
let bob: Record<string, string>;
let bobId: string;
let game: { id: string; slug: string };

const api = async <T>(path: string, init: RequestInit = {}, headers: Record<string, string> = {}): Promise<[number, T]> => {
  const res = await t.request(path, { ...init, headers: { ...headers, ...(init.headers as Record<string, string>) } });
  return [res.status, (await res.json()) as T];
};
const json = (method: string, body: unknown): RequestInit => ({ method, body: JSON.stringify(body) });
async function as(id: number, name: string) {
  t.github.profile = { id, login: name, name, avatarUrl: null, bio: null };
  return bearer((await login(t)).access_token);
}

beforeEach(async () => {
  t = await setup();
  dev = await as(1, "maker");
  const devId = (await api<{ id: string }>("/v1/me", {}, dev))[1].id;
  game = await makeGame(t.db, t.clock.now, { title: "Star Racer", ownerId: devId });
  alice = await as(2, "alice");
  bob = await as(3, "bob");
  bobId = (await api<{ id: string }>("/v1/me", {}, bob))[1].id;
});

describe("chat", () => {
  it("only friends can message, with unread counts", async () => {
    expect((await api(`/v1/chats/${bobId}`, json("POST", { body: "hi" }), alice))[0]).toBe(403);
    await api("/v1/friends/requests", json("POST", { username: "bob" }), alice);
    await api("/v1/friends/requests", json("POST", { username: "alice" }), bob);
    expect((await api<ChatMessage>(`/v1/chats/${bobId}`, json("POST", { body: "hi bob" }), alice))[0]).toBe(201);

    const [, convs] = await api<Conversation[]>("/v1/chats", {}, bob);
    expect(convs[0]!.user.username).toBe("alice");
    expect(convs[0]!.unread).toBe(1);
    expect((await api<{ count: number }>("/v1/chats-unread", {}, bob))[1].count).toBe(1);
    const [, thread] = await api<ChatMessage[]>(`/v1/chats/${convs[0]!.user.id}`, {}, bob);
    expect(thread.map((m) => [m.body, m.fromMe])).toEqual([["hi bob", false]]);
    await api(`/v1/chats/${convs[0]!.user.id}/read`, { method: "POST" }, bob);
    expect((await api<{ count: number }>("/v1/chats-unread", {}, bob))[1].count).toBe(0);
  });
});

describe("achievements", () => {
  it("developer defines them, players unlock them once", async () => {
    await api(`/v1/creator/games/${game.id}/achievements`, json("PUT", {
      achievements: [
        { apiName: "first_win", name: "First win", description: "Win a race" },
        { apiName: "secret", name: "Secret", description: "Find it", hidden: true },
      ],
    }), dev);
    const [, g] = await api<CreatorGame>(`/v1/creator/games/${game.id}`, {}, dev);
    expect(g.achievements.map((a) => a.apiName)).toEqual(["first_win", "secret"]);

    expect((await api(`/v1/games/${game.id}/achievements/first_win/unlock`, { method: "POST" }, alice))[0]).toBe(403);
    await api(`/v1/library/${game.id}`, { method: "PUT" }, alice);
    expect((await api<{ newlyUnlocked: boolean }>(`/v1/games/${game.id}/achievements/first_win/unlock`, { method: "POST" }, alice))[1].newlyUnlocked).toBe(true);
    expect((await api<{ newlyUnlocked: boolean }>(`/v1/games/${game.id}/achievements/first_win/unlock`, { method: "POST" }, alice))[1].newlyUnlocked).toBe(false);

    const [, list] = await api<AchievementView[]>(`/v1/games/${game.id}/achievements`, {}, alice);
    expect(list[0]!.percent).toBe(100);
    expect(list[0]!.unlockedAt).toBeTypeOf("number");
    expect(list[1]!.name).toBe("???");
  });
});

describe("cloud saves", () => {
  it("uploads and downloads the latest save", async () => {
    await api(`/v1/library/${game.id}`, { method: "PUT" }, alice);
    const zip = new Uint8Array([0x50, 0x4b, 3, 4, 1, 2, 3]);
    const sha = "b".repeat(64);
    const up = await t.request(`/v1/library/${game.id}/cloud-save`, {
      method: "PUT",
      body: zip,
      headers: { ...alice, "content-type": "application/zip", "x-content-sha256": sha, "x-device-name": "Gaming PC" },
    });
    expect(up.status).toBe(200);
    const [, info] = await api<CloudSaveInfo>(`/v1/library/${game.id}/cloud-save`, {}, alice);
    expect(info.sha256).toBe(sha);
    expect(info.deviceName).toBe("Gaming PC");
    const down = await t.request(`/v1/library/${game.id}/cloud-save/data`, { headers: alice });
    expect(new Uint8Array(await down.arrayBuffer())).toEqual(zip);
    // Other players can't read it.
    expect((await t.request(`/v1/library/${game.id}/cloud-save/data`, { headers: bob })).status).toBe(404);
  });

  it("rejects non-zip uploads", async () => {
    await api(`/v1/library/${game.id}`, { method: "PUT" }, alice);
    const res = await t.request(`/v1/library/${game.id}/cloud-save`, {
      method: "PUT",
      body: new Uint8Array([1, 2, 3]),
      headers: { ...alice, "content-type": "application/zip", "x-content-sha256": "c".repeat(64) },
    });
    expect(res.status).toBe(400);
  });

  it("validates save paths", async () => {
    const [ok] = await api(`/v1/creator/games/${game.id}`, json("PATCH", { cloudSavePath: "{documents}/My Games/Star Racer" }), dev);
    expect(ok).toBe(200);
    expect((await api(`/v1/creator/games/${game.id}`, json("PATCH", { cloudSavePath: "{documents}/../../etc" }), dev))[0]).toBe(400);
    expect((await api(`/v1/creator/games/${game.id}`, json("PATCH", { cloudSavePath: "C:/Windows" }), dev))[0]).toBe(400);
  });
});
