import { beforeEach, describe, expect, it } from "vitest";
import type { DeviceView, LibraryItem, RemoteInstallView } from "@open-launcher/shared";
import { bearer, login, setup, type TestCtx } from "./helpers";
import { makeGame, makeUser } from "./fixtures";

let t: TestCtx;
let auth: Record<string, string>;
let game: { id: string; slug: string };

const api = async <T>(path: string, init: RequestInit = {}, headers = auth): Promise<[number, T]> => {
  const res = await t.request(path, { ...init, headers: { ...headers, ...(init.headers as Record<string, string>) } });
  return [res.status, (await res.json()) as T];
};
const json = (method: string, body: unknown): RequestInit => ({ method, body: JSON.stringify(body) });

beforeEach(async () => {
  t = await setup();
  const dev = await makeUser(t.db, "devco");
  game = await makeGame(t.db, t.clock.now, { title: "Star Racer", ownerId: dev, platforms: ["windows"] });
  auth = bearer((await login(t)).access_token);
});

describe("remote install", () => {
  it("phone queues an install that the PC picks up", async () => {
    const [, pc] = await api<DeviceView>("/v1/devices", json("POST", { name: "Gaming PC", platform: "windows" }));
    const [, phone] = await api<DeviceView>("/v1/devices", json("POST", { name: "Pixel", platform: "android" }));
    // Re-registering with the id keeps the same device.
    const [, again] = await api<DeviceView>("/v1/devices", json("POST", { id: pc.id, name: "Gaming PC", platform: "windows" }));
    expect(again.id).toBe(pc.id);

    expect((await api("/v1/remote-installs", json("POST", { deviceId: phone.id, gameId: game.id })))[0]).toBe(400);
    const [status, req] = await api<RemoteInstallView>("/v1/remote-installs", json("POST", { deviceId: pc.id, gameId: game.slug }));
    expect(status).toBe(201);
    expect(req.status).toBe("pending");
    // The game lands in the library right away.
    expect((await api<LibraryItem[]>("/v1/library"))[1].map((l) => l.title)).toEqual(["Star Racer"]);

    const [, queue] = await api<RemoteInstallView[]>(`/v1/devices/${pc.id}/remote-installs`);
    expect(queue.map((q) => q.game.title)).toEqual(["Star Racer"]);
    await api(`/v1/remote-installs/${req.id}`, json("PATCH", { status: "done" }));
    expect((await api<RemoteInstallView[]>(`/v1/devices/${pc.id}/remote-installs`))[1]).toEqual([]);
    expect((await api<RemoteInstallView[]>("/v1/remote-installs"))[1][0]!.status).toBe("done");
  });

  it("refuses games without a build for that PC", async () => {
    const [, mac] = await api<DeviceView>("/v1/devices", json("POST", { name: "MacBook", platform: "macos" }));
    expect((await api("/v1/remote-installs", json("POST", { deviceId: mac.id, gameId: game.id })))[0]).toBe(404);
  });
});
