import { createMiddleware } from "hono/factory";
import { eq } from "@open-launcher/db/orm";
import { users } from "@open-launcher/db";
import type { AppEnv, AuthUser } from "../env";
import { forbidden, unauthorized } from "../lib/errors";
import { verifyAccessToken } from "../services/tokens";

async function resolveUser(c: Parameters<Parameters<typeof createMiddleware<AppEnv>>[0]>[0]): Promise<AuthUser | null> {
  const header = c.req.header("authorization");
  if (!header?.startsWith("Bearer ")) return null;
  const claims = await verifyAccessToken(header.slice(7), c.get("env").JWT_SECRET, c.get("deps").now());
  if (!claims) throw unauthorized("Your session expired, sign in again");

  // Look the user up so bans and role changes apply immediately.
  const [u] = await c
    .get("db")
    .select({ id: users.id, username: users.username, role: users.role, isBanned: users.isBanned })
    .from(users)
    .where(eq(users.id, claims.sub))
    .limit(1);
  if (!u) throw unauthorized();
  if (u.isBanned) throw forbidden("This account is banned");
  return { id: u.id, username: u.username, role: u.role };
}

export const requireAuth = createMiddleware<AppEnv>(async (c, next) => {
  const user = await resolveUser(c);
  if (!user) throw unauthorized();
  c.set("user", user);
  await next();
});

/** Sets `user` when a valid token is sent; anonymous requests continue. */
export const optionalAuth = createMiddleware<AppEnv>(async (c, next) => {
  const user = await resolveUser(c);
  if (user) c.set("user", user);
  await next();
});

export const requireAdmin = createMiddleware<AppEnv>(async (c, next) => {
  const user = c.get("user");
  if (!user) throw unauthorized();
  if (user.role !== "admin") throw forbidden("Admins only");
  await next();
});
