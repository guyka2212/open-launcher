import { Hono } from "hono";
import { z } from "zod";
import { and, desc, eq, inArray } from "@open-launcher/db/orm";
import { devices, gameMedia, games, libraryEntries, remoteInstalls, versionAssets } from "@open-launcher/db";
import {
  deviceBody,
  newId,
  remoteInstallBody,
  remoteInstallPatch,
  type DeviceView,
  type RemoteInstallView,
} from "@open-launcher/shared";
import type { AppEnv } from "../env";
import { ApiError, badRequest, notFound } from "../lib/errors";
import { validate } from "../lib/validate";
import { requireAuth } from "../middleware/auth";
import { gameIsUpcoming } from "../services/catalog";
import { findReachableGame } from "../services/game-detail";

const idParam = z.object({ id: z.string().min(1).max(64) });
const ONLINE_MS = 10 * 60_000;
const MAX_DEVICES = 20;

type DeviceRow = typeof devices.$inferSelect;
const view = (d: DeviceRow, nowMs: number): DeviceView => ({
  id: d.id,
  name: d.name,
  platform: d.platform,
  lastSeenAt: d.lastSeenAt?.getTime() ?? null,
  online: !!d.lastSeenAt && nowMs - d.lastSeenAt.getTime() < ONLINE_MS,
});

async function installViews(db: AppEnv["Variables"]["db"], rows: (typeof remoteInstalls.$inferSelect)[]): Promise<RemoteInstallView[]> {
  if (!rows.length) return [];
  const ids = [...new Set(rows.map((r) => r.gameId))];
  const [gameRows, covers] = await Promise.all([
    db.select({ id: games.id, slug: games.slug, title: games.title }).from(games).where(inArray(games.id, ids)),
    db.select({ gameId: gameMedia.gameId, url: gameMedia.url }).from(gameMedia).where(and(inArray(gameMedia.gameId, ids), eq(gameMedia.type, "cover"))),
  ]);
  return rows.flatMap((r) => {
    const g = gameRows.find((x) => x.id === r.gameId);
    if (!g) return [];
    return [{
      id: r.id,
      deviceId: r.deviceId,
      status: r.status,
      createdAt: r.createdAt.getTime(),
      updatedAt: r.updatedAt.getTime(),
      game: { ...g, coverUrl: covers.find((c) => c.gameId === g.id)?.url ?? null },
    }];
  });
}

// Mounted at the API root, so the sign-in check is limited to these paths.
export const deviceRoutes = new Hono<AppEnv>()
  .use("/devices", requireAuth)
  .use("/devices/*", requireAuth)
  .use("/remote-installs", requireAuth)
  .use("/remote-installs/*", requireAuth)

  /** Registers this launcher install (or refreshes it when `id` is known). */
  .post("/devices", validate("json", deviceBody), async (c) => {
    const db = c.get("db");
    const userId = c.get("user").id;
    const nowMs = c.get("deps").now();
    const body = c.req.valid("json");
    if (body.id) {
      const r = await db
        .update(devices)
        .set({ name: body.name, platform: body.platform, lastSeenAt: new Date(nowMs) })
        .where(and(eq(devices.id, body.id), eq(devices.userId, userId)))
        .returning();
      if (r[0]) return c.json(view(r[0], nowMs));
    }
    const mine = await db.select({ id: devices.id }).from(devices).where(eq(devices.userId, userId)).orderBy(desc(devices.lastSeenAt));
    if (mine.length >= MAX_DEVICES) {
      // Forget the device seen longest ago.
      await db.delete(devices).where(eq(devices.id, mine[mine.length - 1]!.id));
    }
    const id = newId(nowMs);
    await db.insert(devices).values({ id, userId, name: body.name, platform: body.platform, lastSeenAt: new Date(nowMs), createdAt: new Date(nowMs) });
    const [row] = await db.select().from(devices).where(eq(devices.id, id)).limit(1);
    return c.json(view(row!, nowMs), 201);
  })

  .get("/devices", async (c) => {
    const nowMs = c.get("deps").now();
    const rows = await c.get("db").select().from(devices).where(eq(devices.userId, c.get("user").id)).orderBy(desc(devices.lastSeenAt));
    return c.json(rows.map((d) => view(d, nowMs)));
  })

  .delete("/devices/:id", validate("param", idParam), async (c) => {
    await c.get("db").delete(devices).where(and(eq(devices.id, c.req.valid("param").id), eq(devices.userId, c.get("user").id)));
    return c.json({ ok: true });
  })

  /** Queues "install this game on that PC". The PC picks it up on its next poll. */
  .post("/remote-installs", validate("json", remoteInstallBody), async (c) => {
    const db = c.get("db");
    const userId = c.get("user").id;
    const nowMs = c.get("deps").now();
    const body = c.req.valid("json");
    const [device] = await db.select().from(devices).where(and(eq(devices.id, body.deviceId), eq(devices.userId, userId))).limit(1);
    if (!device) throw notFound("Device not found");
    if (device.platform === "android") throw badRequest("Remote install works for computers only");
    const g = await findReachableGame(db, body.gameId);
    if (!g) throw notFound("Game not found");
    if (gameIsUpcoming(g, nowMs)) throw new ApiError(403, "not_released", "This game is not released yet");
    const [asset] = g.currentVersionId
      ? await db
          .select({ id: versionAssets.id })
          .from(versionAssets)
          .where(and(eq(versionAssets.versionId, g.currentVersionId), eq(versionAssets.os, device.platform)))
          .limit(1)
      : [];
    if (!asset) throw new ApiError(404, "no_build_for_os", `There is no ${device.platform} build of this game`);

    await db.insert(libraryEntries).values({ userId, gameId: g.id, addedAt: new Date(nowMs) }).onConflictDoNothing();
    const [pending] = await db
      .select()
      .from(remoteInstalls)
      .where(and(eq(remoteInstalls.deviceId, device.id), eq(remoteInstalls.gameId, g.id), inArray(remoteInstalls.status, ["pending", "started"])))
      .limit(1);
    if (pending) return c.json((await installViews(db, [pending]))[0]);
    const id = newId(nowMs);
    await db.insert(remoteInstalls).values({ id, userId, deviceId: device.id, gameId: g.id, createdAt: new Date(nowMs), updatedAt: new Date(nowMs) });
    const [row] = await db.select().from(remoteInstalls).where(eq(remoteInstalls.id, id)).limit(1);
    return c.json((await installViews(db, [row!]))[0], 201);
  })

  /** Recent requests, for the phone to show their status. */
  .get("/remote-installs", async (c) => {
    const db = c.get("db");
    const rows = await db
      .select()
      .from(remoteInstalls)
      .where(eq(remoteInstalls.userId, c.get("user").id))
      .orderBy(desc(remoteInstalls.createdAt))
      .limit(30);
    return c.json(await installViews(db, rows));
  })

  /** Polled by a PC: its pending requests. Also marks the device as seen. */
  .get("/devices/:id/remote-installs", validate("param", idParam), async (c) => {
    const db = c.get("db");
    const nowMs = c.get("deps").now();
    const userId = c.get("user").id;
    const r = await db
      .update(devices)
      .set({ lastSeenAt: new Date(nowMs) })
      .where(and(eq(devices.id, c.req.valid("param").id), eq(devices.userId, userId)))
      .returning({ id: devices.id });
    if (!r.length) throw notFound("Device not found");
    const rows = await db
      .select()
      .from(remoteInstalls)
      .where(and(eq(remoteInstalls.deviceId, r[0]!.id), eq(remoteInstalls.status, "pending")))
      .orderBy(remoteInstalls.createdAt);
    return c.json(await installViews(db, rows));
  })

  .patch("/remote-installs/:id", validate("param", idParam), validate("json", remoteInstallPatch), async (c) => {
    const r = await c
      .get("db")
      .update(remoteInstalls)
      .set({ status: c.req.valid("json").status, updatedAt: new Date(c.get("deps").now()) })
      .where(and(eq(remoteInstalls.id, c.req.valid("param").id), eq(remoteInstalls.userId, c.get("user").id)))
      .returning({ id: remoteInstalls.id });
    if (!r.length) throw notFound("Request not found");
    return c.json({ ok: true });
  });
