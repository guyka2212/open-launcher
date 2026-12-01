import { Hono } from "hono";
import { z } from "zod";
import { and, asc, eq, inArray, sql } from "@open-launcher/db/orm";
import {
  collectionGames,
  collections,
  gameMedia,
  games,
  gameVersions,
  libraryEntries,
  playSessions,
  users,
} from "@open-launcher/db";
import {
  collectionBody,
  collectionGamesBody,
  libraryPatchSchema,
  newId,
  playtimeBody,
  presenceBody,
  randomString,
  updatesBody,
  type CollectionView,
  type LibraryItem,
  type PublicCollection,
  type UpdateInfo,
} from "@open-launcher/shared";
import type { AppEnv } from "../env";
import { ApiError, badRequest, notFound } from "../lib/errors";
import { validate } from "../lib/validate";
import { requireAuth } from "../middleware/auth";
import { developerSummaryCols, gameIsUpcoming, listable, platformsOf, reachable, toCards } from "../services/catalog";
import { findReachableGame } from "../services/game-detail";
import { bumpDailyStat } from "../services/stats";

const idParam = z.object({ id: z.string().min(1).max(120) });
const MAX_SESSION_MINUTES = 24 * 60;
const MAX_COLLECTIONS = 100;

export const libraryRoutes = new Hono<AppEnv>()
  .use("*", requireAuth)

  .get("/", async (c) => {
    const db = c.get("db");
    const nowMs = c.get("deps").now();
    const rows = await db
      .select({ e: libraryEntries, g: games, dev: developerSummaryCols, ver: { id: gameVersions.id, version: gameVersions.version } })
      .from(libraryEntries)
      .innerJoin(games, eq(games.id, libraryEntries.gameId))
      .innerJoin(users, eq(users.id, games.ownerId))
      .leftJoin(gameVersions, eq(gameVersions.id, games.currentVersionId))
      .where(eq(libraryEntries.userId, c.get("user").id))
      .orderBy(asc(sql`${games.title} collate nocase`));
    const ids = rows.map((r) => r.g.id);
    const media = ids.length
      ? await db
          .select({ gameId: gameMedia.gameId, type: gameMedia.type, url: gameMedia.url })
          .from(gameMedia)
          .where(and(inArray(gameMedia.gameId, ids), inArray(gameMedia.type, ["cover", "header"])))
      : [];
    const img = (id: string, type: string) => media.find((m) => m.gameId === id && m.type === type)?.url ?? null;
    const items: LibraryItem[] = rows.map(({ e, g, dev, ver }) => {
      const available = (g.status === "published" || g.status === "unlisted") && !g.isHidden;
      return {
        gameId: g.id,
        slug: g.slug,
        title: g.title,
        coverUrl: img(g.id, "cover"),
        headerUrl: img(g.id, "header"),
        platforms: platformsOf(g),
        developer: dev,
        addedAt: e.addedAt.getTime(),
        favorite: e.favorite,
        hidden: e.hidden,
        playtimeMinutes: e.playtimeMinutes,
        lastPlayedAt: e.lastPlayedAt?.getTime() ?? null,
        autoUpdate: e.autoUpdate,
        releaseAt: g.releaseAt?.getTime() ?? null,
        isUpcoming: gameIsUpcoming(g, nowMs),
        available,
        cloudSavePath: g.cloudSavePath,
        currentVersion: available && ver?.id ? { id: ver.id, version: ver.version } : null,
      };
    });
    return c.json(items);
  })

  .put("/:id", validate("param", idParam), async (c) => {
    const db = c.get("db");
    const g = await findReachableGame(db, c.req.valid("param").id);
    if (!g) throw notFound("Game not found");
    if (gameIsUpcoming(g, c.get("deps").now())) throw new ApiError(403, "not_released", "This game is not released yet");
    await db
      .insert(libraryEntries)
      .values({ userId: c.get("user").id, gameId: g.id, addedAt: new Date(c.get("deps").now()) })
      .onConflictDoNothing();
    return c.json({ inLibrary: true });
  })

  .delete("/:id", validate("param", idParam), async (c) => {
    await c
      .get("db")
      .delete(libraryEntries)
      .where(and(eq(libraryEntries.userId, c.get("user").id), eq(libraryEntries.gameId, c.req.valid("param").id)));
    return c.json({ inLibrary: false });
  })

  .patch("/:id", validate("param", idParam), validate("json", libraryPatchSchema), async (c) => {
    const r = await c
      .get("db")
      .update(libraryEntries)
      .set(c.req.valid("json"))
      .where(and(eq(libraryEntries.userId, c.get("user").id), eq(libraryEntries.gameId, c.req.valid("param").id)))
      .returning({ gameId: libraryEntries.gameId });
    if (!r.length) throw notFound("That game is not in your library");
    return c.json({ ok: true });
  })

  /** Records finished play sessions. Safe to resend: sessions are keyed by a client id. */
  .post("/playtime", validate("json", playtimeBody), async (c) => {
    const db = c.get("db");
    const userId = c.get("user").id;
    const nowMs = c.get("deps").now();
    let recorded = 0;
    for (const s of c.req.valid("json").sessions) {
      if (s.startedAt > nowMs + 5 * 60_000) continue; // ignore clocks far in the future
      const minutes = Math.min(MAX_SESSION_MINUTES, Math.round((s.endedAt - s.startedAt) / 60_000));
      const [entry] = await db
        .select({ gameId: libraryEntries.gameId })
        .from(libraryEntries)
        .where(and(eq(libraryEntries.userId, userId), eq(libraryEntries.gameId, s.gameId)))
        .limit(1);
      if (!entry) continue;
      const inserted = await db
        .insert(playSessions)
        .values({ id: `${userId}:${s.id}`.slice(0, 120), userId, gameId: s.gameId, startedAt: new Date(s.startedAt), endedAt: new Date(s.endedAt), minutes })
        .onConflictDoNothing()
        .returning({ id: playSessions.id });
      if (!inserted.length) continue;
      recorded++;
      await db
        .update(libraryEntries)
        .set({
          playtimeMinutes: sql`${libraryEntries.playtimeMinutes} + ${minutes}`,
          lastPlayedAt: sql`max(coalesce(${libraryEntries.lastPlayedAt}, 0), ${s.endedAt})`,
        })
        .where(and(eq(libraryEntries.userId, userId), eq(libraryEntries.gameId, s.gameId)));
      if (minutes > 0) {
        await db.update(games).set({ totalPlaytimeMinutes: sql`${games.totalPlaytimeMinutes} + ${minutes}` }).where(eq(games.id, s.gameId));
        await bumpDailyStat(db, s.gameId, "playtimeMinutes", s.endedAt, minutes);
      }
    }
    return c.json({ recorded });
  })

  /** Which installed games have a newer version. */
  .post("/updates", validate("json", updatesBody), async (c) => {
    const installed = c.req.valid("json").installed;
    if (!installed.length) return c.json([]);
    const db = c.get("db");
    const nowMs = c.get("deps").now();
    const rows = await db
      .select({ g: games, v: gameVersions })
      .from(games)
      .innerJoin(gameVersions, eq(gameVersions.id, games.currentVersionId))
      .where(and(reachable(), inArray(games.id, installed.map((i) => i.gameId))));
    const have = new Map(installed.map((i) => [i.gameId, i.versionId]));
    const out: UpdateInfo[] = rows
      .filter(({ g, v }) => !gameIsUpcoming(g, nowMs) && have.get(g.id) !== v.id)
      .map(({ g, v }) => ({ gameId: g.id, versionId: v.id, version: v.version, patchNotesMd: v.patchNotesMd }));
    return c.json(out);
  });

// ---------- presence ----------
export const presenceRoutes = new Hono<AppEnv>().put("/", requireAuth, validate("json", presenceBody), async (c) => {
  const nowMs = c.get("deps").now();
  await c
    .get("db")
    .update(users)
    .set({ currentGameId: c.req.valid("json").gameId, presenceUpdatedAt: new Date(nowMs), lastSeenAt: new Date(nowMs) })
    .where(eq(users.id, c.get("user").id));
  return c.json({ ok: true });
});

// ---------- collections ----------

async function collectionView(db: AppEnv["Variables"]["db"], rows: (typeof collections.$inferSelect)[]): Promise<CollectionView[]> {
  if (!rows.length) return [];
  const links = await db
    .select({ collectionId: collectionGames.collectionId, gameId: collectionGames.gameId })
    .from(collectionGames)
    .where(inArray(collectionGames.collectionId, rows.map((r) => r.id)))
    .orderBy(asc(collectionGames.sortOrder));
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    description: r.description,
    isPublic: r.isPublic,
    shareSlug: r.shareSlug,
    gameIds: links.filter((l) => l.collectionId === r.id).map((l) => l.gameId),
    createdAt: r.createdAt.getTime(),
  }));
}

async function ownCollection(db: AppEnv["Variables"]["db"], userId: string, id: string) {
  const [col] = await db
    .select()
    .from(collections)
    .where(and(eq(collections.id, id), eq(collections.userId, userId)))
    .limit(1);
  if (!col) throw notFound("Collection not found");
  return col;
}

export const collectionRoutes = new Hono<AppEnv>()
  .get("/", requireAuth, async (c) => {
    const db = c.get("db");
    const rows = await db
      .select()
      .from(collections)
      .where(eq(collections.userId, c.get("user").id))
      .orderBy(asc(collections.sortOrder), asc(collections.createdAt));
    return c.json(await collectionView(db, rows));
  })
  .post("/", requireAuth, validate("json", collectionBody), async (c) => {
    const db = c.get("db");
    const userId = c.get("user").id;
    const [count] = await db.select({ n: sql<number>`count(*)` }).from(collections).where(eq(collections.userId, userId));
    if (Number(count?.n ?? 0) >= MAX_COLLECTIONS) throw badRequest(`At most ${MAX_COLLECTIONS} collections`);
    const nowMs = c.get("deps").now();
    const body = c.req.valid("json");
    const id = newId(nowMs);
    await db.insert(collections).values({
      id,
      userId,
      name: body.name,
      description: body.description ?? "",
      isPublic: body.isPublic ?? false,
      shareSlug: randomString(10),
      sortOrder: Number(count?.n ?? 0),
      createdAt: new Date(nowMs),
    });
    return c.json((await collectionView(db, [await ownCollection(db, userId, id)]))[0], 201);
  })
  .patch("/:id", requireAuth, validate("param", idParam), validate("json", collectionBody.partial()), async (c) => {
    const db = c.get("db");
    const col = await ownCollection(db, c.get("user").id, c.req.valid("param").id);
    await db
      .update(collections)
      .set({ ...c.req.valid("json"), updatedAt: new Date(c.get("deps").now()) })
      .where(eq(collections.id, col.id));
    return c.json((await collectionView(db, [await ownCollection(db, c.get("user").id, col.id)]))[0]);
  })
  .delete("/:id", requireAuth, validate("param", idParam), async (c) => {
    const db = c.get("db");
    const col = await ownCollection(db, c.get("user").id, c.req.valid("param").id);
    await db.delete(collections).where(eq(collections.id, col.id));
    return c.json({ ok: true });
  })
  /** Replaces the collection's ordered game list (only games in the user's library). */
  .put("/:id/games", requireAuth, validate("param", idParam), validate("json", collectionGamesBody), async (c) => {
    const db = c.get("db");
    const userId = c.get("user").id;
    const col = await ownCollection(db, userId, c.req.valid("param").id);
    const wanted = [...new Set(c.req.valid("json").gameIds)];
    const owned = wanted.length
      ? new Set(
          (
            await db
              .select({ gameId: libraryEntries.gameId })
              .from(libraryEntries)
              .where(and(eq(libraryEntries.userId, userId), inArray(libraryEntries.gameId, wanted)))
          ).map((r) => r.gameId),
        )
      : new Set<string>();
    const ids = wanted.filter((id) => owned.has(id));
    await db.delete(collectionGames).where(eq(collectionGames.collectionId, col.id));
    for (let i = 0; i < ids.length; i += 200) {
      await db
        .insert(collectionGames)
        .values(ids.slice(i, i + 200).map((gameId, j) => ({ collectionId: col.id, gameId, sortOrder: i + j })));
    }
    return c.json((await collectionView(db, [col]))[0]);
  });

/** Public share links: /v1/c/:slug */
export const sharedCollectionRoutes = new Hono<AppEnv>()
  .get("/:slug", validate("param", z.object({ slug: z.string().min(4).max(32) })), async (c) => {
    const db = c.get("db");
    const [row] = await db
      .select({ col: collections, owner: developerSummaryCols })
      .from(collections)
      .innerJoin(users, eq(users.id, collections.userId))
      .where(and(eq(collections.shareSlug, c.req.valid("param").slug), eq(collections.isPublic, true)))
      .limit(1);
    if (!row) throw notFound("Collection not found or private");
    const list = await db
      .select({ g: games })
      .from(collectionGames)
      .innerJoin(games, eq(games.id, collectionGames.gameId))
      .where(and(eq(collectionGames.collectionId, row.col.id), listable()))
      .orderBy(asc(collectionGames.sortOrder));
    const out: PublicCollection = {
      name: row.col.name,
      description: row.col.description,
      owner: row.owner,
      games: await toCards(db, list.map((l) => l.g), c.get("deps").now()),
    };
    return c.json(out);
  })
  /** Copies a public collection into the signed-in user's library and collections. */
  .post("/:slug/copy", requireAuth, validate("param", z.object({ slug: z.string().min(4).max(32) })), async (c) => {
    const db = c.get("db");
    const userId = c.get("user").id;
    const nowMs = c.get("deps").now();
    const [src] = await db
      .select()
      .from(collections)
      .where(and(eq(collections.shareSlug, c.req.valid("param").slug), eq(collections.isPublic, true)))
      .limit(1);
    if (!src) throw notFound("Collection not found or private");
    const list = await db
      .select({ g: games })
      .from(collectionGames)
      .innerJoin(games, eq(games.id, collectionGames.gameId))
      .where(and(eq(collectionGames.collectionId, src.id), listable()))
      .orderBy(asc(collectionGames.sortOrder));
    const released = list.map((l) => l.g).filter((g) => !gameIsUpcoming(g, nowMs));
    for (const g of released) {
      await db.insert(libraryEntries).values({ userId, gameId: g.id, addedAt: new Date(nowMs) }).onConflictDoNothing();
    }
    const id = newId(nowMs);
    await db.insert(collections).values({
      id,
      userId,
      name: src.name,
      description: src.description,
      shareSlug: randomString(10),
      copiedFromId: src.id,
      createdAt: new Date(nowMs),
    });
    if (released.length) {
      await db.insert(collectionGames).values(released.map((g, i) => ({ collectionId: id, gameId: g.id, sortOrder: i })));
    }
    return c.json({ id, added: released.length }, 201);
  });

