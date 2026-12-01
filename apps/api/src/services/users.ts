import { and, eq } from "@open-launcher/db/orm";
import { oauthAccounts, users, type Db } from "@open-launcher/db";
import { LIMITS, newId, randomString } from "@open-launcher/shared";
import type { GithubProfile } from "../lib/github-oauth";

/** Finds the user linked to this GitHub account, or creates one. Refreshes avatar and username. */
export async function upsertGithubUser(db: Db, gh: GithubProfile, nowMs: number, adminLogins = "") {
  const u = await upsertUser(db, gh, nowMs);
  // Bootstrap admins from config (ADMIN_GITHUB_LOGINS="alice,bob"); never demotes anyone.
  const admins = adminLogins.split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);
  if (u.role !== "admin" && admins.includes(gh.login.toLowerCase())) {
    await db.update(users).set({ role: "admin" }).where(eq(users.id, u.id));
    return { ...u, role: "admin" as const };
  }
  return u;
}

async function upsertUser(db: Db, gh: GithubProfile, nowMs: number) {
  const providerAccountId = String(gh.id);
  const [link] = await db
    .select({ userId: oauthAccounts.userId })
    .from(oauthAccounts)
    .where(and(eq(oauthAccounts.provider, "github"), eq(oauthAccounts.providerAccountId, providerAccountId)))
    .limit(1);

  if (link) {
    await db
      .update(users)
      .set({ avatarUrl: gh.avatarUrl, lastSeenAt: new Date(nowMs), updatedAt: new Date(nowMs) })
      .where(eq(users.id, link.userId));
    await db
      .update(oauthAccounts)
      .set({ providerUsername: gh.login })
      .where(and(eq(oauthAccounts.provider, "github"), eq(oauthAccounts.providerAccountId, providerAccountId)));
    const [u] = await db.select().from(users).where(eq(users.id, link.userId)).limit(1);
    return u!;
  }

  const id = newId(nowMs);
  const username = await availableUsername(db, gh.login.toLowerCase());
  await db.insert(users).values({
    id,
    username,
    displayName: (gh.name || gh.login).slice(0, LIMITS.displayNameMax),
    avatarUrl: gh.avatarUrl,
    bio: (gh.bio ?? "").slice(0, LIMITS.bioMax),
    lastSeenAt: new Date(nowMs),
  });
  await db.insert(oauthAccounts).values({
    id: newId(nowMs),
    userId: id,
    provider: "github",
    providerAccountId,
    providerUsername: gh.login,
  });
  const [u] = await db.select().from(users).where(eq(users.id, id)).limit(1);
  return u!;
}

/** GitHub logins are unique, but a renamed account can free a name someone else then takes. */
async function availableUsername(db: Db, wanted: string): Promise<string> {
  let candidate = wanted;
  for (let i = 0; i < 5; i++) {
    const [taken] = await db.select({ id: users.id }).from(users).where(eq(users.username, candidate)).limit(1);
    if (!taken) return candidate;
    candidate = `${wanted}-${randomString(4)}`;
  }
  return `${wanted}-${randomString(8)}`;
}

export function publicMe(u: typeof users.$inferSelect) {
  return {
    id: u.id,
    username: u.username,
    displayName: u.displayName,
    avatarUrl: u.avatarUrl,
    bio: u.bio,
    role: u.role,
    createdAt: u.createdAt.getTime(),
  };
}
