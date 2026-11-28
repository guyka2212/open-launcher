import { Hono } from "hono";
import { eq } from "@open-launcher/db/orm";
import { users } from "@open-launcher/db";
import type { AppEnv } from "../env";
import { notFound } from "../lib/errors";
import { requireAuth } from "../middleware/auth";
import { publicMe } from "../services/users";

export const meRoutes = new Hono<AppEnv>().get("/", requireAuth, async (c) => {
  const [u] = await c.get("db").select().from(users).where(eq(users.id, c.get("user").id)).limit(1);
  if (!u) throw notFound();
  return c.json(publicMe(u));
});
