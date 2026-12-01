import { Hono } from "hono";
import { z } from "zod";
import { and, asc, desc, eq, inArray, isNull, lt, or, sql } from "@open-launcher/db/orm";
import { achievements, cloudSaves, friendships, libraryEntries, messages, userAchievements, users } from "@open-launcher/db";
import {
  CLOUD_SAVE_MAX_BYTES,
  achievementApiName,
  achievementsBody,
  chatMessageBody,
  newId,
  type AchievementView,
  type ChatMessage,
  type CloudSaveInfo,
  type Conversation,
} from "@open-launcher/shared";
import type { AppEnv } from "../env";
import { ApiError, badRequest, forbidden, notFound } from "../lib/errors";
import { validate } from "../lib/validate";
import { optionalAuth, requireAuth } from "../middleware/auth";
import { rateLimit } from "../middleware/rate-limit";
import { editableGame } from "../services/creator";
import { findReachableGame } from "../services/game-detail";

const idParam = z.object({ id: z.string().min(1).max(120) });
const userParam = z.object({ userId: z.string().min(1).max(64) });
const ONLINE_MS = 5 * 60_000;

async function areFriends(db: AppEnv["Variables"]["db"], a: string, b: string) {
  const [low, high] = a < b ? [a, b] : [b, a];
  const [row] = await db
    .select({ s: friendships.status })
    .from(friendships)
    .where(and(eq(friendships.userLowId, low), eq(friendships.userHighId, high)))
    .limit(1);
  return row?.s === "accepted";
}

async function libraryHas(db: AppEnv["Variables"]["db"], userId: string, gameId: string) {
  const [row] = await db
    .select({ g: libraryEntries.gameId })
    .from(libraryEntries)
    .where(and(eq(libraryEntries.userId, userId), eq(libraryEntries.gameId, gameId)))
    .limit(1);
  return !!row;
}

const toMessage = (m: typeof messages.$inferSelect, me: string): ChatMessage => ({
  id: m.id,
  fromMe: m.senderId === me,
  body: m.body,
  createdAt: m.createdAt.getTime(),
  read: m.readAt !== null,
});

export const extrasRoutes = new Hono<AppEnv>()
  // ---------- chat ----------
  .get("/chats", requireAuth, async (c) => {
    const db = c.get("db");
    const me = c.get("user").id;
    const nowMs = c.get("deps").now();
    const recent = await db
      .select()
      .from(messages)
      .where(or(eq(messages.senderId, me), eq(messages.recipientId, me)))
      .orderBy(desc(messages.createdAt))
      .limit(500);
    const byUser = new Map<string, { last: typeof messages.$inferSelect; unread: number }>();
    for (const m of recent) {
      const other = m.senderId === me ? m.recipientId : m.senderId;
      const cur = byUser.get(other);
      const unread = m.recipientId === me && !m.readAt ? 1 : 0;
      if (cur) cur.unread += unread;
      else byUser.set(other, { last: m, unread });
    }
    const ids = [...byUser.keys()];
    const people = ids.length ? await db.select().from(users).where(inArray(users.id, ids)) : [];
    const out: Conversation[] = ids.flatMap((id) => {
      const u = people.find((p) => p.id === id);
      const conv = byUser.get(id)!;
      if (!u) return [];
      return [{
        user: {
          id: u.id,
          username: u.username,
          displayName: u.displayName,
          avatarUrl: u.avatarUrl,
          presence: { online: !!u.lastSeenAt && nowMs - u.lastSeenAt.getTime() < ONLINE_MS, playing: null },
        },
        last: toMessage(conv.last, me),
        unread: conv.unread,
      }];
    });
    return c.json(out);
  })

  .get(
    "/chats/:userId",
    requireAuth,
    validate("param", userParam),
    validate("query", z.object({ before: z.coerce.number().int().positive().optional() })),
    async (c) => {
      const db = c.get("db");
      const me = c.get("user").id;
      const other = c.req.valid("param").userId;
      const before = c.req.valid("query").before;
      const rows = await db
        .select()
        .from(messages)
        .where(
          and(
            or(and(eq(messages.senderId, me), eq(messages.recipientId, other)), and(eq(messages.senderId, other), eq(messages.recipientId, me))),
            before ? lt(messages.createdAt, new Date(before)) : undefined,
          ),
        )
        .orderBy(desc(messages.createdAt))
        .limit(50);
      return c.json(rows.reverse().map((m) => toMessage(m, me)));
    },
  )

  .post(
    "/chats/:userId",
    requireAuth,
    rateLimit({ bucket: "chat", limit: 30, windowSeconds: 60, by: "user" }),
    validate("param", userParam),
    validate("json", chatMessageBody),
    async (c) => {
      const db = c.get("db");
      const me = c.get("user").id;
      const other = c.req.valid("param").userId;
      if (!(await areFriends(db, me, other))) throw forbidden("You can only message friends");
      const nowMs = c.get("deps").now();
      const id = newId(nowMs);
      await db.insert(messages).values({ id, senderId: me, recipientId: other, body: c.req.valid("json").body, createdAt: new Date(nowMs) });
      const [m] = await db.select().from(messages).where(eq(messages.id, id)).limit(1);
      return c.json(toMessage(m!, me), 201);
    },
  )

  .post("/chats/:userId/read", requireAuth, validate("param", userParam), async (c) => {
    await c
      .get("db")
      .update(messages)
      .set({ readAt: new Date(c.get("deps").now()) })
      .where(and(eq(messages.senderId, c.req.valid("param").userId), eq(messages.recipientId, c.get("user").id), isNull(messages.readAt)));
    return c.json({ ok: true });
  })

  .get("/chats-unread", requireAuth, async (c) => {
    const [row] = await c
      .get("db")
      .select({ n: sql<number>`count(*)` })
      .from(messages)
      .where(and(eq(messages.recipientId, c.get("user").id), isNull(messages.readAt)));
    return c.json({ count: Number(row?.n ?? 0) });
  })

  // ---------- achievements ----------
  .get("/games/:id/achievements", optionalAuth, validate("param", idParam), async (c) => {
    const db = c.get("db");
    const g = await findReachableGame(db, c.req.valid("param").id);
    if (!g) throw notFound("Game not found");
    const viewer = c.get("user");
    const [list, [owners], mine] = await Promise.all([
      db.select().from(achievements).where(eq(achievements.gameId, g.id)).orderBy(asc(achievements.sortOrder)),
      db.select({ n: sql<number>`count(*)` }).from(libraryEntries).where(eq(libraryEntries.gameId, g.id)),
      viewer
        ? db
            .select({ id: userAchievements.achievementId, at: userAchievements.unlockedAt })
            .from(userAchievements)
            .innerJoin(achievements, eq(achievements.id, userAchievements.achievementId))
            .where(and(eq(userAchievements.userId, viewer.id), eq(achievements.gameId, g.id)))
        : Promise.resolve([]),
    ]);
    const total = Math.max(1, Number(owners?.n ?? 0));
    const out: AchievementView[] = list.map((a) => {
      const unlocked = mine.find((m) => m.id === a.id);
      const masked = a.hidden && !unlocked;
      return {
        apiName: masked ? "" : a.apiName,
        name: masked ? "???" : a.name,
        description: masked ? "" : a.description,
        hidden: a.hidden,
        percent: Math.round((a.unlockCount / total) * 1000) / 10,
        ...(viewer ? { unlockedAt: unlocked?.at.getTime() ?? null } : {}),
      };
    });
    return c.json(out);
  })

  /** Called by the launcher when a game reports an unlock through the local SDK. */
  .post(
    "/games/:id/achievements/:apiName/unlock",
    requireAuth,
    rateLimit({ bucket: "ach", limit: 120, windowSeconds: 3600, by: "user" }),
    validate("param", idParam.extend({ apiName: achievementApiName })),
    async (c) => {
      const db = c.get("db");
      const me = c.get("user").id;
      const { id, apiName } = c.req.valid("param");
      const g = await findReachableGame(db, id);
      if (!g) throw notFound("Game not found");
      if (!(await libraryHas(db, me, g.id))) throw new ApiError(403, "not_in_library", "The game isn't in your library");
      const [a] = await db
        .select()
        .from(achievements)
        .where(and(eq(achievements.gameId, g.id), eq(achievements.apiName, apiName)))
        .limit(1);
      if (!a) throw notFound("No achievement with that API name");
      const inserted = await db
        .insert(userAchievements)
        .values({ userId: me, achievementId: a.id, unlockedAt: new Date(c.get("deps").now()) })
        .onConflictDoNothing()
        .returning({ id: userAchievements.achievementId });
      if (inserted.length) await db.update(achievements).set({ unlockCount: sql`${achievements.unlockCount} + 1` }).where(eq(achievements.id, a.id));
      return c.json({ newlyUnlocked: inserted.length > 0, name: a.name, description: a.description });
    },
  )

  /** Replaces a game's achievement list (developer). Unlocks of kept API names are preserved. */
  .put("/creator/games/:id/achievements", requireAuth, validate("param", idParam), validate("json", achievementsBody), async (c) => {
    const db = c.get("db");
    const g = await editableGame(db, c.get("user"), c.req.valid("param").id);
    const wanted = c.req.valid("json").achievements;
    const existing = await db.select().from(achievements).where(eq(achievements.gameId, g.id));
    const gone = existing.filter((e) => !wanted.some((w) => w.apiName === e.apiName)).map((e) => e.id);
    if (gone.length) await db.delete(achievements).where(inArray(achievements.id, gone));
    const nowMs = c.get("deps").now();
    for (const [i, w] of wanted.entries()) {
      const cur = existing.find((e) => e.apiName === w.apiName);
      if (cur) {
        await db.update(achievements).set({ name: w.name, description: w.description, hidden: w.hidden, sortOrder: i }).where(eq(achievements.id, cur.id));
      } else {
        await db.insert(achievements).values({ id: newId(nowMs), gameId: g.id, ...w, sortOrder: i });
      }
    }
    return c.json({ ok: true, count: wanted.length });
  })

  // ---------- cloud saves ----------
  .get("/library/:id/cloud-save", requireAuth, validate("param", idParam), async (c) => {
    const [row] = await c
      .get("db")
      .select({ sha256: cloudSaves.sha256, sizeBytes: cloudSaves.sizeBytes, updatedAt: cloudSaves.updatedAt, deviceName: cloudSaves.deviceName })
      .from(cloudSaves)
      .where(and(eq(cloudSaves.userId, c.get("user").id), eq(cloudSaves.gameId, c.req.valid("param").id)))
      .limit(1);
    const out: CloudSaveInfo | null = row ? { ...row, updatedAt: row.updatedAt.getTime() } : null;
    return c.json(out);
  })

  .get("/library/:id/cloud-save/data", requireAuth, validate("param", idParam), async (c) => {
    const [row] = await c
      .get("db")
      .select({ data: cloudSaves.data, sha256: cloudSaves.sha256 })
      .from(cloudSaves)
      .where(and(eq(cloudSaves.userId, c.get("user").id), eq(cloudSaves.gameId, c.req.valid("param").id)))
      .limit(1);
    if (!row) throw notFound("No cloud save");
    const bytes = new Uint8Array(row.data);
    return c.body(bytes, 200, { "Content-Type": "application/zip", "X-Content-Sha256": row.sha256, "Cache-Control": "no-store" });
  })

  /** Uploads the zipped save folder. Body: raw zip bytes. Headers: X-Content-Sha256, X-Device-Name. */
  .put(
    "/library/:id/cloud-save",
    requireAuth,
    rateLimit({ bucket: "cloudsave", limit: 60, windowSeconds: 3600, by: "user" }),
    validate("param", idParam),
    async (c) => {
      const db = c.get("db");
      const me = c.get("user").id;
      const gameId = c.req.valid("param").id;
      if (!(await libraryHas(db, me, gameId))) throw new ApiError(403, "not_in_library", "The game isn't in your library");
      const sha = (c.req.header("x-content-sha256") ?? "").toLowerCase();
      if (!/^[a-f0-9]{64}$/.test(sha)) throw badRequest("Send the save's content hash in X-Content-Sha256");
      const len = Number(c.req.header("content-length") ?? 0);
      if (len > CLOUD_SAVE_MAX_BYTES) throw new ApiError(413, "too_large", "Cloud saves are limited to 4 MB");
      const bytes = new Uint8Array(await c.req.arrayBuffer());
      if (bytes.byteLength === 0) throw badRequest("Empty save");
      if (bytes.byteLength > CLOUD_SAVE_MAX_BYTES) throw new ApiError(413, "too_large", "Cloud saves are limited to 4 MB");
      // A zip file starts with "PK".
      if (bytes[0] !== 0x50 || bytes[1] !== 0x4b) throw badRequest("Upload a zip file");
      const device = (c.req.header("x-device-name") ?? "").slice(0, 60);
      const nowMs = c.get("deps").now();
      await db
        .insert(cloudSaves)
        .values({ userId: me, gameId, sha256: sha, sizeBytes: bytes.byteLength, data: Buffer.from(bytes), deviceName: device, updatedAt: new Date(nowMs) })
        .onConflictDoUpdate({
          target: [cloudSaves.userId, cloudSaves.gameId],
          set: { sha256: sha, sizeBytes: bytes.byteLength, data: Buffer.from(bytes), deviceName: device, updatedAt: new Date(nowMs) },
        });
      return c.json({ ok: true, updatedAt: nowMs });
    },
  );
