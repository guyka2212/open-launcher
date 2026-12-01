import { beforeEach, describe, expect, it } from "vitest";
import type { AdminAction, AdminReport, GameDetail, StoreHome } from "@open-launcher/shared";
import { bearer, login, setup, TEST_ENV, type TestCtx } from "./helpers";
import { makeGame } from "./fixtures";

let t: TestCtx;
let admin: Record<string, string>;
let user: Record<string, string>;
let userId: string;
let game: { id: string; slug: string };

const api = async <T>(path: string, init: RequestInit = {}, headers: Record<string, string> = {}): Promise<[number, T]> => {
  const res = await t.request(path, { ...init, headers: { ...headers, ...(init.headers as Record<string, string>) } });
  return [res.status, (await res.json()) as T];
};
const json = (method: string, body: unknown): RequestInit => ({ method, body: JSON.stringify(body) });

beforeEach(async () => {
  // "boss" is listed in ADMIN_GITHUB_LOGINS for this suite.
  (TEST_ENV as Record<string, string>).ADMIN_GITHUB_LOGINS = "boss";
  t = await setup();
  t.github.profile = { id: 10, login: "Boss", name: "Boss", avatarUrl: null, bio: null };
  admin = bearer((await login(t)).access_token);
  t.github.profile = { id: 11, login: "maker", name: "Maker", avatarUrl: null, bio: null };
  user = bearer((await login(t)).access_token);
  userId = (await api<{ id: string }>("/v1/me", {}, user))[1].id;
  game = await makeGame(t.db, t.clock.now, { title: "Sketchy Game", ownerId: userId });
});

describe("admin", () => {
  it("bootstraps admins from config and blocks everyone else", async () => {
    expect((await api<{ role: string }>("/v1/me", {}, admin))[1].role).toBe("admin");
    expect((await api("/v1/admin/overview", {}, user))[0]).toBe(403);
    expect((await api("/v1/admin/overview", {}, admin))[0]).toBe(200);
  });

  it("handles a report by hiding the game", async () => {
    await api("/v1/reports", json("POST", { targetType: "game", targetId: game.id, reason: "malware", details: "virus" }), user);
    const [, list] = await api<AdminReport[]>("/v1/admin/reports", {}, admin);
    expect(list[0]!.target?.label).toBe("Sketchy Game");

    await api(`/v1/admin/games/${game.id}/hide`, json("POST", { reason: "Contains malware" }), admin);
    await api(`/v1/admin/reports/${list[0]!.id}/resolve`, json("POST", { status: "resolved", note: "hidden" }), admin);
    expect((await api(`/v1/games/${game.slug}`))[0]).toBe(404);
    expect((await api<AdminReport[]>("/v1/admin/reports", {}, admin))[1]).toEqual([]);

    const [, log] = await api<AdminAction[]>("/v1/admin/log", {}, admin);
    expect(log.map((l) => l.action)).toEqual(["report_resolved", "hide_game"]);
  });

  it("features games on the store home", async () => {
    await api(`/v1/admin/games/${game.id}/feature`, json("PUT", { rank: 1 }), admin);
    const [, home] = await api<StoreHome>("/v1/store/home");
    expect(home.featured.map((g) => g.title)).toEqual(["Sketchy Game"]);
  });

  it("bans a user, revoking access and hiding their games", async () => {
    await api(`/v1/admin/users/${userId}/ban`, json("POST", { reason: "Spam" }), admin);
    expect((await api("/v1/me", {}, user))[0]).toBe(403);
    expect((await api<GameDetail>(`/v1/games/${game.slug}`))[0]).toBe(404);
    await api(`/v1/admin/users/${userId}/unban`, { method: "POST" }, admin);
    expect((await api(`/v1/games/${game.slug}`))[0]).toBe(200);
  });
});
