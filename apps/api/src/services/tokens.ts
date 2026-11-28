import { signJwt, verifyJwt } from "../lib/jwt";
import { and, eq, isNull } from "@open-launcher/db/orm";
import { refreshTokens, users, type Db } from "@open-launcher/db";
import { TOKEN_TTL, newId, type TokenPair } from "@open-launcher/shared";
import { randomToken, sha256Hex } from "../lib/crypto";
import { ApiError, forbidden } from "../lib/errors";

interface AccessClaims {
  sub: string;
  role: string;
  typ: "access";
  iat: number;
  exp: number;
}

export async function verifyAccessToken(token: string, secret: string, nowMs: number): Promise<AccessClaims | null> {
  const claims = await verifyJwt<AccessClaims>(token, secret, nowMs);
  return claims && claims.typ === "access" && typeof claims.sub === "string" ? claims : null;
}

export async function issueTokenPair(
  db: Db,
  p: { userId: string; role: string; secret: string; nowMs: number; familyId?: string; userAgent?: string },
): Promise<TokenPair & { refreshId: string }> {
  const iat = Math.floor(p.nowMs / 1000);
  const accessExp = iat + TOKEN_TTL.access;
  const access = await signJwt({ sub: p.userId, role: p.role, typ: "access", iat, exp: accessExp }, p.secret);

  const refresh = `rt_${randomToken(32)}`;
  const refreshId = newId(p.nowMs);
  const refreshExp = p.nowMs + TOKEN_TTL.refresh * 1000;
  await db.insert(refreshTokens).values({
    id: refreshId,
    userId: p.userId,
    tokenHash: await sha256Hex(refresh),
    familyId: p.familyId ?? newId(p.nowMs),
    expiresAt: new Date(refreshExp),
    userAgent: p.userAgent?.slice(0, 200),
  });

  return {
    access_token: access,
    access_expires_at: accessExp * 1000,
    refresh_token: refresh,
    refresh_expires_at: refreshExp,
    refreshId,
  };
}

const invalidRefresh = () => new ApiError(401, "invalid_refresh_token", "Your session expired, sign in again");

/**
 * Rotates a refresh token. Using a token that was already rotated (a stolen copy)
 * revokes the whole family, which signs out every device that came from that login.
 */
export async function rotateRefreshToken(
  db: Db,
  p: { refreshToken: string; secret: string; nowMs: number; userAgent?: string },
): Promise<TokenPair> {
  const hash = await sha256Hex(p.refreshToken);
  const [row] = await db.select().from(refreshTokens).where(eq(refreshTokens.tokenHash, hash)).limit(1);
  if (!row) throw invalidRefresh();

  if (row.revokedAt) {
    await revokeFamily(db, row.familyId, p.nowMs);
    throw invalidRefresh();
  }
  if (row.expiresAt.getTime() <= p.nowMs) throw invalidRefresh();

  // Claim this token atomically so two parallel refreshes cannot both succeed.
  const claimed = await db
    .update(refreshTokens)
    .set({ revokedAt: new Date(p.nowMs) })
    .where(and(eq(refreshTokens.id, row.id), isNull(refreshTokens.revokedAt)))
    .returning({ id: refreshTokens.id });
  if (claimed.length === 0) {
    await revokeFamily(db, row.familyId, p.nowMs);
    throw invalidRefresh();
  }

  const [u] = await db
    .select({ role: users.role, isBanned: users.isBanned })
    .from(users)
    .where(eq(users.id, row.userId))
    .limit(1);
  if (!u) throw invalidRefresh();
  if (u.isBanned) throw forbidden("This account is banned");

  const pair = await issueTokenPair(db, {
    userId: row.userId,
    role: u.role,
    secret: p.secret,
    nowMs: p.nowMs,
    familyId: row.familyId,
    userAgent: p.userAgent,
  });
  await db.update(refreshTokens).set({ replacedBy: pair.refreshId }).where(eq(refreshTokens.id, row.id));
  const { refreshId: _r, ...out } = pair;
  return out;
}

export async function revokeFamily(db: Db, familyId: string, nowMs: number) {
  await db
    .update(refreshTokens)
    .set({ revokedAt: new Date(nowMs) })
    .where(and(eq(refreshTokens.familyId, familyId), isNull(refreshTokens.revokedAt)));
}

export async function revokeByToken(db: Db, userId: string, refreshToken: string, nowMs: number) {
  const hash = await sha256Hex(refreshToken);
  const [row] = await db
    .select({ familyId: refreshTokens.familyId, userId: refreshTokens.userId })
    .from(refreshTokens)
    .where(eq(refreshTokens.tokenHash, hash))
    .limit(1);
  if (row && row.userId === userId) await revokeFamily(db, row.familyId, nowMs);
}

export async function revokeAllForUser(db: Db, userId: string, nowMs: number) {
  await db
    .update(refreshTokens)
    .set({ revokedAt: new Date(nowMs) })
    .where(and(eq(refreshTokens.userId, userId), isNull(refreshTokens.revokedAt)));
}
