import { beforeEach, describe, expect, it } from "vitest";
import { and, eq } from "@open-launcher/db/orm";
import { games, libraryEntries, users } from "@open-launcher/db";
import type { DownloadInfo, GameCard, GameDetail, Page, StoreHome } from "@open-launcher/shared";
import { bearer, login, setup, type TestCtx } from "./helpers";
import { makeGame, makeReview, makeUser } from "./fixtures";

let t: TestCtx;
let dev: string;
const DAY = 86_400_000;

const getJson = async <T>(path: string, headers?: HeadersInit): Promise<[number, T]> => {
  const res = await t.request(path, { headers });
  return [res.status, (await res.json()) as T];
};
const titles = (cards: { title: string }[]) => cards.map((c) => c.title).sort();

beforeEach(async () => {
  t = await setup();
  dev = await makeUser(t.db, "devco");
  const now = t.clock.now;
  await makeGame(t.db, now, { title: "Star Racer", ownerId: dev, tags: ["Racing", "3D"], platforms: ["windows", "linux", "macos"], reviews: [90, 100], downloads: 500, popularity: 50, featured: 1, short: "Fast racing among the stars" });
  await makeGame(t.db, now, { title: "Pixel Cave", ownerId: dev, tags: ["Platformer", "Pixel Art", "2D"], platforms: ["windows"], reviews: [30, 100], downloads: 100, popularity: 10 });
  await makeGame(t.db, now, { title: "Night Drive", ownerId: dev, tags: ["Racing", "Pixel Art"], platforms: ["linux"], reviews: [8, 10], downloads: 50, popularity: 30 });
  await makeGame(t.db, now, { title: "Future Quest", ownerId: dev, tags: ["RPG"], releaseInDays: 5 });
  await makeGame(t.db, now, { title: "Secret Draft", ownerId: dev, status: "draft", tags: ["Racing"] });
  await makeGame(t.db, now, { title: "Banned Game", ownerId: dev, hidden: true, tags: ["Racing"] });
  await makeGame(t.db, now, { title: "Unlisted Gem", ownerId: dev, status: "unlisted", tags: ["Racing"] });
});

describe("store home", () => {
  it("returns sections with only public games", async () => {
    const [status, home] = await getJson<StoreHome>("/v1/store/home");
    expect(status).toBe(200);
    expect(home.featured.map((g) => g.title)).toEqual(["Star Racer"]);
    expect(home.comingSoon.map((g) => g.title)).toEqual(["Future Quest"]);
    expect(home.comingSoon[0]!.isUpcoming).toBe(true);
    expect(titles(home.newReleases)).toEqual(["Night Drive", "Pixel Cave", "Star Racer"]);
    expect(home.popularThisWeek[0]!.title).toBe("Star Racer");
    expect(home.topRated[0]!.title).toBe("Star Racer");
    const all = JSON.stringify(home);
    for (const hidden of ["Secret Draft", "Banned Game", "Unlisted Gem"]) expect(all).not.toContain(hidden);
    expect(home.tags.find((x) => x.slug === "racing")?.count).toBe(2);
  });

  it("builds cards with cover, tags, platforms and review label", async () => {
    const [, home] = await getJson<StoreHome>("/v1/store/home");
    const card = home.featured[0]!;
    expect(card.coverUrl).toBe("https://img.test/star-racer/cover.png");
    expect(card.platforms).toEqual(["windows", "macos", "linux"]);
    expect(card.tags.sort()).toEqual(["3D", "Racing"]);
    expect(card.reviews).toMatchObject({ percent: 90, label: "Very Positive", total: 100 });
  });
});

describe("search", () => {
  const search = (qs: string) => getJson<Page<GameCard>>(`/v1/games?${qs}`);

  it("full-text matches titles, descriptions and tags by prefix", async () => {
    expect(titles((await search("q=star"))[1].items)).toEqual(["Star Racer"]);
    expect(titles((await search("q=pix"))[1].items)).toEqual(["Night Drive", "Pixel Cave"]); // tag "Pixel Art"
    expect(titles((await search("q=among stars"))[1].items)).toEqual(["Star Racer"]);
    expect((await search("q=zzzz"))[1].items).toEqual([]);
  });

  it("never returns private games and survives FTS syntax in input", async () => {
    expect(titles((await search("q=secret"))[1].items)).toEqual([]);
    expect(titles((await search("q=unlisted"))[1].items)).toEqual([]);
    for (const evil of ['"', "NEAR(", "title:star", "* OR *", "')--", "-", "star\"*"]) {
      const [status] = await search(`q=${encodeURIComponent(evil)}`);
      expect(status).toBe(200);
    }
  });

  it("filters by tags (all must match), platform, release status and rating", async () => {
    expect(titles((await search("tags=racing"))[1].items)).toEqual(["Night Drive", "Star Racer"]);
    expect(titles((await search("tags=racing,pixel-art"))[1].items)).toEqual(["Night Drive"]);
    expect(titles((await search("platform=macos"))[1].items)).toEqual(["Star Racer"]);
    expect(titles((await search("release=upcoming"))[1].items)).toEqual(["Future Quest"]);
    expect(titles((await search("minRating=80"))[1].items)).toEqual(["Night Drive", "Star Racer"]);
  });

  it("sorts and paginates", async () => {
    const [, byDl] = await search("sort=downloads&release=released");
    expect(byDl.items.map((g) => g.title)).toEqual(["Star Racer", "Pixel Cave", "Night Drive"]);
    const [, p1] = await search("sort=downloads&release=released&limit=2");
    expect(p1.items).toHaveLength(2);
    expect(p1.total).toBe(3);
    const [, p2] = await search(`sort=downloads&release=released&limit=2&cursor=${p1.nextCursor}`);
    expect(p2.items.map((g) => g.title)).toEqual(["Night Drive"]);
    expect(p2.nextCursor).toBeNull();
  });

  it("validates query input", async () => {
    expect((await search("sort=bogus"))[0]).toBe(400);
    expect((await search("limit=500"))[0]).toBe(400);
    expect((await search("platform=amiga"))[0]).toBe(400);
  });

  it("suggests as you type", async () => {
    const [, items] = await getJson<{ title: string }[]>("/v1/games/suggest?q=ni");
    expect(items.map((i) => i.title)).toEqual(["Night Drive"]);
  });
});

describe("game page", () => {
  it("loads by slug or id, and never includes download URLs", async () => {
    const [s1, bySlug] = await getJson<GameDetail>("/v1/games/star-racer");
    const [s2, byId] = await getJson<GameDetail>("/v1/games/g_star-racer");
    expect([s1, s2]).toEqual([200, 200]);
    expect(byId.id).toBe(bySlug.id);
    expect(bySlug.developer.username).toBe("devco");
    expect(bySlug.currentVersion?.builds.map((b) => b.os)).toEqual(["windows", "linux", "macos"]);
    expect(JSON.stringify(bySlug)).not.toContain("releases/download");
    expect(bySlug.viewer).toBeUndefined();
  });

  it("404s for drafts and hidden games, allows unlisted by link", async () => {
    expect((await getJson("/v1/games/secret-draft"))[0]).toBe(404);
    expect((await getJson("/v1/games/banned-game"))[0]).toBe(404);
    expect((await getJson("/v1/games/unlisted-gem"))[0]).toBe(200);
  });

  it("shows viewer state when signed in", async () => {
    const pair = await login(t);
    const [, g] = await getJson<GameDetail>("/v1/games/star-racer", bearer(pair.access_token));
    expect(g.viewer).toEqual({ inLibrary: false, wishlisted: false, following: false, isOwner: false });
  });

  it("finds related games by shared tags", async () => {
    const [, related] = await getJson<GameCard[]>("/v1/games/night-drive/related");
    expect(related.map((g) => g.title)).toEqual(["Star Racer", "Pixel Cave"]); // 1 shared tag each, by popularity
  });

  it("lists reviews with sort, filter and pagination", async () => {
    const p1 = await makeUser(t.db, "p1");
    const p2 = await makeUser(t.db, "p2");
    const p3 = await makeUser(t.db, "p3");
    await makeReview(t.db, { id: "r1", gameId: "g_star-racer", userId: p1, positive: true, helpful: 1, createdAt: new Date(t.clock.now - 3 * DAY) });
    await makeReview(t.db, { id: "r2", gameId: "g_star-racer", userId: p2, positive: false, helpful: 9, createdAt: new Date(t.clock.now - 2 * DAY) });
    await makeReview(t.db, { id: "r3", gameId: "g_star-racer", userId: p3, positive: true, helpful: 5, createdAt: new Date(t.clock.now - 1 * DAY) });

    const [, helpful] = await getJson<Page<{ id: string }>>("/v1/games/star-racer/reviews");
    expect(helpful.items.map((r) => r.id)).toEqual(["r2", "r3", "r1"]);
    const [, recent] = await getJson<Page<{ id: string }>>("/v1/games/star-racer/reviews?sort=recent&limit=2");
    expect(recent.items.map((r) => r.id)).toEqual(["r3", "r2"]);
    expect(recent.nextCursor).toBe("2");
    const [, neg] = await getJson<Page<{ id: string }>>("/v1/games/star-racer/reviews?filter=negative");
    expect(neg.items.map((r) => r.id)).toEqual(["r2"]);
  });

  it("hides versions scheduled for the future", async () => {
    await makeGame(t.db, t.clock.now, { title: "Patchy", ownerId: dev, versionReleaseInDays: 2 });
    const [, versions] = await getJson<unknown[]>("/v1/games/patchy/versions");
    expect(versions).toEqual([]);
    t.clock.now += 3 * DAY;
    const [, later] = await getJson<unknown[]>("/v1/games/patchy/versions");
    expect(later).toHaveLength(1);
  });

  it("counts a page view once per viewer per day", async () => {
    const view = () => t.request("/v1/games/star-racer/view", { method: "POST" });
    expect(await (await view()).json()).toEqual({ counted: true });
    expect(await (await view()).json()).toEqual({ counted: false });
    t.clock.now += DAY;
    expect(await (await view()).json()).toEqual({ counted: true });
    const [g] = await t.db.select({ v: games.viewCount }).from(games).where(eq(games.id, "g_star-racer"));
    expect(g!.v).toBe(2);
  });

  it("developer page lists their public games", async () => {
    const [status, page] = await getJson<{ games: GameCard[] }>("/v1/developers/devco");
    expect(status).toBe(200);
    expect(titles(page.games)).toEqual(["Future Quest", "Night Drive", "Pixel Cave", "Star Racer"]);
    expect((await getJson("/v1/developers/nobody"))[0]).toBe(404);
  });
});

describe("download + release-date lock", () => {
  const download = (slug: string, os: string, token?: string) =>
    t.request(`/v1/games/${slug}/download?os=${os}`, { headers: token ? bearer(token) : {} });

  it("requires sign-in", async () => {
    expect((await download("star-racer", "windows")).status).toBe(401);
  });

  it("locks unreleased games until the release time, then unlocks", async () => {
    const { access_token } = await login(t);
    const locked = await download("future-quest", "windows", access_token);
    expect(locked.status).toBe(403);
    const body = (await locked.json()) as { error: { code: string } };
    expect(body.error.code).toBe("not_released");
    expect(JSON.stringify(body)).not.toContain("releases/download");

    t.clock.now += 5 * DAY + 1000;
    const { access_token: fresh } = await login(t);
    const open = await download("future-quest", "windows", fresh);
    expect(open.status).toBe(200);
    expect(((await open.json()) as DownloadInfo).url).toContain("releases/download");
  });

  it("returns the asset, adds the game to the library and counts once per day", async () => {
    const { access_token } = await login(t);
    const res = await download("star-racer", "linux", access_token);
    expect(res.status).toBe(200);
    const info = (await res.json()) as DownloadInfo;
    expect(info).toMatchObject({ os: "linux", fileName: "star-racer-linux.zip", sha256: "a".repeat(64), version: "1.0.0" });

    const [me] = await t.db.select().from(users).where(eq(users.username, "octo-cat"));
    const lib = await t.db.select().from(libraryEntries).where(and(eq(libraryEntries.userId, me!.id), eq(libraryEntries.gameId, "g_star-racer")));
    expect(lib).toHaveLength(1);

    await download("star-racer", "linux", access_token);
    const [g] = await t.db.select({ d: games.downloadCount }).from(games).where(eq(games.id, "g_star-racer"));
    expect(g!.d).toBe(501);
  });

  it("404s for a missing OS build, drafts and hidden games", async () => {
    const { access_token } = await login(t);
    expect((await download("pixel-cave", "macos", access_token)).status).toBe(404);
    expect((await download("secret-draft", "windows", access_token)).status).toBe(404);
    expect((await download("banned-game", "windows", access_token)).status).toBe(404);
    expect((await download("star-racer", "amiga", access_token)).status).toBe(400);
  });
});
