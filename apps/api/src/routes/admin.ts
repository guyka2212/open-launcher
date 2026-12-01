import { Hono } from "hono";
import { z } from "zod";
import { and, desc, eq, gte, inArray, isNotNull, or, sql } from "@open-launcher/db/orm";
import { adminActions, games, newsPosts, refreshTokens, reports, reviews, users, type Db } from "@open-launcher/db";
import {
  REPORT_STATUSES,
  newId,
  wilsonLowerBound,
  type AdminAction,
  type AdminGame,
  type AdminOverview,
  type AdminReport,
  type AdminUser,
} from "@open-launcher/shared";
import type { AppEnv } from "../env";
import { badRequest, notFound } from "../lib/errors";
import { validate } from "../lib/validate";
import { requireAdmin, requireAuth } from "../middleware/auth";
import { developerSummaryCols } from "../services/catalog";

const idParam = z.object({ id: z.string().min(1).max(64) });
const reasonBody = z.object({ reason: z.string().trim().min(3, "Give a short reason").max(500) });
const searchQuery = z.object({ q: z.string().trim().max(100).optional(), limit: z.coerce.number().int().min(1).max(100).default(50) });

async function log(db: Db, adminId: string, action: string, targetType: string, targetId: string, reason: string | null, nowMs: number) {
  await db.insert(adminActions).values({ id: newId(nowMs), adminId, action, targetType, targetId, reason, createdAt: new Date(nowMs) });
}

async function refreshGameReviews(db: Db, gameId: string) {
  const [row] = await db
    .select({ total: sql<number>`count(*)`, positive: sql<number>`coalesce(sum(case when ${reviews.isPositive} then 1 else 0 end), 0)` })
    .from(reviews)
    .where(and(eq(reviews.gameId, gameId), eq(reviews.isHidden, false)));
  const total = Number(row?.total ?? 0);
  const positive = Number(row?.positive ?? 0);
  await db.update(games).set({ reviewTotal: total, reviewPositive: positive, ratingScore: wilsonLowerBound(positive, total) }).where(eq(games.id, gameId));
}

const like = (q: string) => `%${q.toLowerCase().replace(/[%_]/g, "")}%`;

export const adminRoutes = new Hono<AppEnv>()
  .use("*", requireAuth, requireAdmin)

  .get("/overview", async (c) => {
    const db = c.get("db");
    const week = new Date(c.get("deps").now() - 7 * 86_400_000);
    const count = async (q: Promise<{ n: number }[]>) => Number((await q)[0]?.n ?? 0);
    const n = sql<number>`count(*)`;
    const out: AdminOverview = {
      users: await count(db.select({ n }).from(users)),
      games: await count(db.select({ n }).from(games)),
      published: await count(db.select({ n }).from(games).where(eq(games.status, "published"))),
      openReports: await count(db.select({ n }).from(reports).where(eq(reports.status, "open"))),
      reviews: await count(db.select({ n }).from(reviews)),
      newUsers7d: await count(db.select({ n }).from(users).where(gte(users.createdAt, week))),
    };
    return c.json(out);
  })

  // ----- reports -----
  .get("/reports", validate("query", z.object({ status: z.enum(REPORT_STATUSES).default("open") })), async (c) => {
    const db = c.get("db");
    const rows = await db
      .select({ r: reports, reporter: developerSummaryCols })
      .from(reports)
      .innerJoin(users, eq(users.id, reports.reporterId))
      .where(eq(reports.status, c.req.valid("query").status))
      .orderBy(desc(reports.createdAt))
      .limit(100);
    const ids = (t: string) => rows.filter((r) => r.r.targetType === t).map((r) => r.r.targetId);
    const [gameRows, reviewRows, userRows] = await Promise.all([
      ids("game").length ? db.select().from(games).where(inArray(games.id, ids("game"))) : [],
      ids("review").length
        ? db.select({ r: reviews, slug: games.slug, title: games.title }).from(reviews).innerJoin(games, eq(games.id, reviews.gameId)).where(inArray(reviews.id, ids("review")))
        : [],
      ids("user").length ? db.select().from(users).where(inArray(users.id, ids("user"))) : [],
    ]);
    const out: AdminReport[] = rows.map(({ r, reporter }) => {
      let target: AdminReport["target"] = null;
      if (r.targetType === "game") {
        const g = gameRows.find((x) => x.id === r.targetId);
        if (g) target = { label: g.title, slug: g.slug, hidden: g.isHidden };
      } else if (r.targetType === "review") {
        const v = reviewRows.find((x) => x.r.id === r.targetId);
        if (v) target = { label: `Review on ${v.title}`, slug: v.slug, hidden: v.r.isHidden, body: v.r.body.slice(0, 600) };
      } else {
        const u = userRows.find((x) => x.id === r.targetId);
        if (u) target = { label: u.displayName, username: u.username, hidden: u.isBanned };
      }
      return {
        id: r.id,
        targetType: r.targetType,
        targetId: r.targetId,
        reason: r.reason,
        details: r.details,
        status: r.status,
        createdAt: r.createdAt.getTime(),
        reporter,
        target,
        resolutionNote: r.resolutionNote,
      };
    });
    return c.json(out);
  })

  .post(
    "/reports/:id/resolve",
    validate("param", idParam),
    validate("json", z.object({ status: z.enum(["resolved", "dismissed"]), note: z.string().trim().max(500).optional() })),
    async (c) => {
      const db = c.get("db");
      const nowMs = c.get("deps").now();
      const body = c.req.valid("json");
      const r = await db
        .update(reports)
        .set({ status: body.status, resolutionNote: body.note ?? null, resolvedBy: c.get("user").id, resolvedAt: new Date(nowMs) })
        .where(eq(reports.id, c.req.valid("param").id))
        .returning({ id: reports.id });
      if (!r.length) throw notFound("Report not found");
      await log(db, c.get("user").id, `report_${body.status}`, "report", r[0]!.id, body.note ?? null, nowMs);
      return c.json({ ok: true });
    },
  )

  // ----- games -----
  .get("/games", validate("query", searchQuery), async (c) => {
    const db = c.get("db");
    const { q, limit } = c.req.valid("query");
    const rows = await db
      .select({ g: games, owner: developerSummaryCols })
      .from(games)
      .innerJoin(users, eq(users.id, games.ownerId))
      .where(q ? or(sql`lower(${games.title}) like ${like(q)}`, sql`${games.slug} like ${like(q)}`, sql`${users.username} like ${like(q)}`) : undefined)
      .orderBy(desc(games.createdAt))
      .limit(limit);
    const out: AdminGame[] = rows.map(({ g, owner }) => ({
      id: g.id,
      slug: g.slug,
      title: g.title,
      status: g.status,
      isHidden: g.isHidden,
      hiddenReason: g.hiddenReason,
      featuredRank: g.featuredRank,
      owner,
      downloadCount: g.downloadCount,
      createdAt: g.createdAt.getTime(),
    }));
    return c.json(out);
  })

  .post("/games/:id/hide", validate("param", idParam), validate("json", reasonBody), async (c) => {
    const db = c.get("db");
    const { reason } = c.req.valid("json");
    const r = await db.update(games).set({ isHidden: true, hiddenReason: reason }).where(eq(games.id, c.req.valid("param").id)).returning({ id: games.id });
    if (!r.length) throw notFound("Game not found");
    await log(db, c.get("user").id, "hide_game", "game", r[0]!.id, reason, c.get("deps").now());
    return c.json({ ok: true });
  })

  .post("/games/:id/unhide", validate("param", idParam), async (c) => {
    const db = c.get("db");
    const r = await db.update(games).set({ isHidden: false, hiddenReason: null }).where(eq(games.id, c.req.valid("param").id)).returning({ id: games.id });
    if (!r.length) throw notFound("Game not found");
    await log(db, c.get("user").id, "unhide_game", "game", r[0]!.id, null, c.get("deps").now());
    return c.json({ ok: true });
  })

  /** Sets the store's Featured order (1 = first) or removes the game from Featured (null). */
  .put("/games/:id/feature", validate("param", idParam), validate("json", z.object({ rank: z.number().int().min(1).max(100).nullable() })), async (c) => {
    const db = c.get("db");
    const { rank } = c.req.valid("json");
    const r = await db.update(games).set({ featuredRank: rank }).where(eq(games.id, c.req.valid("param").id)).returning({ id: games.id });
    if (!r.length) throw notFound("Game not found");
    await log(db, c.get("user").id, rank === null ? "unfeature_game" : "feature_game", "game", r[0]!.id, rank === null ? null : `rank ${rank}`, c.get("deps").now());
    return c.json({ ok: true });
  })

  .get("/featured", async (c) => {
    const rows = await c
      .get("db")
      .select({ id: games.id, title: games.title, slug: games.slug, rank: games.featuredRank })
      .from(games)
      .where(isNotNull(games.featuredRank))
      .orderBy(games.featuredRank);
    return c.json(rows);
  })

  // ----- reviews & news -----
  .post("/reviews/:id/:action{hide|unhide}", validate("param", idParam.extend({ action: z.enum(["hide", "unhide"]) })), async (c) => {
    const db = c.get("db");
    const { id, action } = c.req.valid("param");
    const r = await db.update(reviews).set({ isHidden: action === "hide" }).where(eq(reviews.id, id)).returning({ gameId: reviews.gameId });
    if (!r.length) throw notFound("Review not found");
    await refreshGameReviews(db, r[0]!.gameId);
    await log(db, c.get("user").id, `${action}_review`, "review", id, null, c.get("deps").now());
    return c.json({ ok: true });
  })

  .post("/news/:id/:action{hide|unhide}", validate("param", idParam.extend({ action: z.enum(["hide", "unhide"]) })), async (c) => {
    const db = c.get("db");
    const { id, action } = c.req.valid("param");
    const r = await db.update(newsPosts).set({ isHidden: action === "hide" }).where(eq(newsPosts.id, id)).returning({ id: newsPosts.id });
    if (!r.length) throw notFound("Post not found");
    await log(db, c.get("user").id, `${action}_news`, "news", id, null, c.get("deps").now());
    return c.json({ ok: true });
  })

  // ----- users -----
  .get("/users", validate("query", searchQuery), async (c) => {
    const { q, limit } = c.req.valid("query");
    const rows = await c
      .get("db")
      .select()
      .from(users)
      .where(q ? or(sql`${users.username} like ${like(q)}`, sql`lower(${users.displayName}) like ${like(q)}`) : undefined)
      .orderBy(desc(users.createdAt))
      .limit(limit);
    const out: AdminUser[] = rows.map((u) => ({
      id: u.id,
      username: u.username,
      displayName: u.displayName,
      avatarUrl: u.avatarUrl,
      role: u.role,
      isBanned: u.isBanned,
      banReason: u.banReason,
      createdAt: u.createdAt.getTime(),
      lastSeenAt: u.lastSeenAt?.getTime() ?? null,
    }));
    return c.json(out);
  })

  /** Bans a user: blocks sign-in and API access, revokes sessions and hides their games. */
  .post("/users/:id/ban", validate("param", idParam), validate("json", reasonBody), async (c) => {
    const db = c.get("db");
    const nowMs = c.get("deps").now();
    const id = c.req.valid("param").id;
    if (id === c.get("user").id) throw badRequest("You can't ban yourself");
    const { reason } = c.req.valid("json");
    const r = await db.update(users).set({ isBanned: true, banReason: reason, bannedAt: new Date(nowMs) }).where(eq(users.id, id)).returning({ id: users.id });
    if (!r.length) throw notFound("User not found");
    await db.update(refreshTokens).set({ revokedAt: new Date(nowMs) }).where(eq(refreshTokens.userId, id));
    await db.update(games).set({ isHidden: true, hiddenReason: `Developer banned: ${reason}` }).where(and(eq(games.ownerId, id), eq(games.isHidden, false)));
    await log(db, c.get("user").id, "ban_user", "user", id, reason, nowMs);
    return c.json({ ok: true });
  })

  .post("/users/:id/unban", validate("param", idParam), async (c) => {
    const db = c.get("db");
    const id = c.req.valid("param").id;
    const r = await db.update(users).set({ isBanned: false, banReason: null, bannedAt: null }).where(eq(users.id, id)).returning({ id: users.id });
    if (!r.length) throw notFound("User not found");
    await db
      .update(games)
      .set({ isHidden: false, hiddenReason: null })
      .where(and(eq(games.ownerId, id), sql`${games.hiddenReason} like 'Developer banned:%'`));
    await log(db, c.get("user").id, "unban_user", "user", id, null, c.get("deps").now());
    return c.json({ ok: true });
  })

  .put("/users/:id/role", validate("param", idParam), validate("json", z.object({ role: z.enum(["user", "admin"]) })), async (c) => {
    const db = c.get("db");
    const id = c.req.valid("param").id;
    if (id === c.get("user").id) throw badRequest("You can't change your own role");
    const { role } = c.req.valid("json");
    const r = await db.update(users).set({ role }).where(eq(users.id, id)).returning({ id: users.id });
    if (!r.length) throw notFound("User not found");
    await log(db, c.get("user").id, `set_role_${role}`, "user", id, null, c.get("deps").now());
    return c.json({ ok: true });
  })

  .get("/log", async (c) => {
    const rows = await c
      .get("db")
      .select({ a: adminActions, admin: developerSummaryCols })
      .from(adminActions)
      .innerJoin(users, eq(users.id, adminActions.adminId))
      .orderBy(desc(adminActions.createdAt))
      .limit(200);
    const out: AdminAction[] = rows.map(({ a, admin }) => ({
      id: a.id,
      action: a.action,
      targetType: a.targetType,
      targetId: a.targetId,
      reason: a.reason,
      createdAt: a.createdAt.getTime(),
      admin,
    }));
    return c.json(out);
  });
