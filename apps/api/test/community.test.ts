import { beforeEach, describe, expect, it } from "vitest";
import type { FeedItem, FriendsView, GameDetail, MyReview, NotificationView, Page, ProfileView, ReviewView } from "@open-launcher/shared";
import { bearer, login, setup, type TestCtx } from "./helpers";
import { makeGame, makeUser } from "./fixtures";

let t: TestCtx;
let alice: Record<string, string>;
let bob: Record<string, string>;
let devAuth: Record<string, string>;
let game: { id: string; slug: string };

const api = async <T>(path: string, init: RequestInit = {}, headers: Record<string, string> = {}): Promise<[number, T]> => {
  const res = await t.request(path, { ...init, headers: { ...headers, ...(init.headers as Record<string, string>) } });
  return [res.status, (await res.json()) as T];
};
const json = (method: string, body: unknown): RequestInit => ({ method, body: JSON.stringify(body) });

async function as(id: number, login_: string) {
  t.github.profile = { id, login: login_, name: login_, avatarUrl: null, bio: null };
  return bearer((await login(t)).access_token);
}

beforeEach(async () => {
  t = await setup();
  devAuth = await as(1, "maker");
  const [, me] = await api<{ id: string }>("/v1/me", {}, devAuth);
  game = await makeGame(t.db, t.clock.now, { title: "Star Racer", ownerId: me.id });
  alice = await as(2, "alice");
  bob = await as(3, "bob");
  await makeUser(t.db, "nobody");
});

describe("reviews", () => {
  it("needs the game in the library", async () => {
    expect((await api(`/v1/games/${game.id}/review`, json("PUT", { isPositive: true, body: "Great fun all round" }), alice))[0]).toBe(403);
  });

  it("writes, edits, votes, replies and updates the score", async () => {
    await api(`/v1/library/${game.id}`, { method: "PUT" }, alice);
    expect((await api(`/v1/games/${game.id}/review`, json("PUT", { isPositive: true, body: "Great fun all round" }), alice))[0]).toBe(201);
    let [, page] = await api<GameDetail>(`/v1/games/${game.id}`);
    expect(page.reviews.total).toBe(1);
    expect(page.reviews.percent).toBe(100);

    expect((await api(`/v1/games/${game.id}/review`, json("PUT", { isPositive: false, body: "Changed my mind about it" }), alice))[0]).toBe(200);
    [, page] = await api<GameDetail>(`/v1/games/${game.id}`);
    expect(page.reviews.percent).toBe(0);
    const [, mine] = await api<MyReview>(`/v1/games/${game.id}/my-review`, {}, alice);
    expect(mine.body).toBe("Changed my mind about it");

    await api(`/v1/reviews/${mine.id}/vote`, json("PUT", { helpful: true }), bob);
    expect((await api(`/v1/reviews/${mine.id}/vote`, json("PUT", { helpful: true }), alice))[0]).toBe(400);
    expect((await api(`/v1/reviews/${mine.id}/reply`, json("PUT", { body: "Thanks!" }), bob))[0]).toBe(403);
    expect((await api(`/v1/reviews/${mine.id}/reply`, json("PUT", { body: "Thanks for the feedback" }), devAuth))[0]).toBe(200);

    const [, list] = await api<Page<ReviewView>>(`/v1/games/${game.id}/reviews`);
    expect(list.items[0]!.helpfulCount).toBe(1);
    expect(list.items[0]!.reply?.body).toBe("Thanks for the feedback");
    const [, notes] = await api<{ items: NotificationView[] }>("/v1/notifications", {}, alice);
    expect(notes.items.map((n) => n.type)).toContain("review_reply");
  });

  it("stops developers reviewing their own game", async () => {
    await api(`/v1/library/${game.id}`, { method: "PUT" }, devAuth);
    expect((await api(`/v1/games/${game.id}/review`, json("PUT", { isPositive: true, body: "My game is the best" }), devAuth))[0]).toBe(403);
  });
});

describe("friends", () => {
  it("sends, accepts and lists friends with presence", async () => {
    expect((await api("/v1/friends/requests", json("POST", { username: "bob" }), alice))[0]).toBe(201);
    let [, bobView] = await api<FriendsView>("/v1/friends", {}, bob);
    expect(bobView.incoming.map((u) => u.username)).toEqual(["alice"]);
    const aliceId = bobView.incoming[0]!.id;
    await api(`/v1/friends/${aliceId}/accept`, { method: "POST" }, bob);

    await api(`/v1/library/${game.id}`, { method: "PUT" }, alice);
    await api("/v1/me/presence", json("PUT", { gameId: game.id }), alice);
    [, bobView] = await api<FriendsView>("/v1/friends", {}, bob);
    expect(bobView.friends[0]!.presence?.playing?.title).toBe("Star Racer");

    const [, notes] = await api<{ items: NotificationView[] }>("/v1/notifications", {}, alice);
    expect(notes.items.map((n) => n.type)).toContain("friend_accepted");
  });

  it("auto-accepts when both send requests", async () => {
    await api("/v1/friends/requests", json("POST", { username: "bob" }), alice);
    const [, r] = await api<{ state: string }>("/v1/friends/requests", json("POST", { username: "alice" }), bob);
    expect(r.state).toBe("friends");
  });

  it("blocking stops requests", async () => {
    const [, prof] = await api<ProfileView>("/v1/users/alice", {}, bob);
    await api(`/v1/friends/${prof.id}/block`, { method: "POST" }, bob);
    expect((await api("/v1/friends/requests", json("POST", { username: "bob" }), alice))[0]).toBe(403);
  });
});

describe("profiles and feed", () => {
  it("shows a profile with stats and edits it", async () => {
    await api("/v1/me", json("PATCH", { displayName: "Alice A.", bio: "I like racing" }), alice);
    const [, p] = await api<ProfileView>("/v1/users/alice");
    expect(p.displayName).toBe("Alice A.");
    expect(p.bio).toBe("I like racing");
    expect(p.friendState).toBe("none");
    expect(p.presence.playing).toBeNull();
  });

  it("feeds friends' play sessions and reviews", async () => {
    await api("/v1/friends/requests", json("POST", { username: "bob" }), alice);
    await api("/v1/friends/requests", json("POST", { username: "alice" }), bob);
    await api(`/v1/library/${game.id}`, { method: "PUT" }, alice);
    await api("/v1/library/playtime", json("POST", { sessions: [{ id: "abcdefgh1", gameId: game.id, startedAt: t.clock.now - 3_600_000, endedAt: t.clock.now }] }), alice);
    await api(`/v1/games/${game.id}/review`, json("PUT", { isPositive: true, body: "Loved every minute" }), alice);
    const [, feed] = await api<FeedItem[]>("/v1/feed", {}, bob);
    expect(feed.map((f) => f.kind).sort()).toEqual(["played", "review"]);
  });

  it("files reports", async () => {
    expect((await api("/v1/reports", json("POST", { targetType: "game", targetId: game.id, reason: "spam" }), alice))[0]).toBe(201);
  });
});
