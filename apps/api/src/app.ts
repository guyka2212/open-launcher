import { Hono } from "hono";
import { cors } from "hono/cors";
import { secureHeaders } from "hono/secure-headers";
import { sql } from "@open-launcher/db/orm";
import { envSchema, type AppEnv, type Deps } from "./env";
import { ApiError } from "./lib/errors";
import { authRoutes } from "./routes/auth";
import { meRoutes } from "./routes/me";
import { storeRoutes } from "./routes/store";
import { creatorRoutes } from "./routes/creator";
import { mediaRoutes } from "./routes/media";
import { socialRoutes } from "./routes/social";
import { communityRoutes } from "./routes/community";
import { adminRoutes } from "./routes/admin";
import { deviceRoutes } from "./routes/devices";
import { extrasRoutes } from "./routes/extras";
import { collectionRoutes, libraryRoutes, presenceRoutes, sharedCollectionRoutes } from "./routes/library";

export function createApp(deps: Deps) {
  const app = new Hono<AppEnv>();

  // Validate env once per isolate; a missing secret fails loudly instead of half-working.
  let cachedEnv: AppEnv["Variables"]["env"] | null = null;
  app.use("*", async (c, next) => {
    if (!cachedEnv) {
      const parsed = envSchema.safeParse(c.env ?? {});
      if (!parsed.success) {
        console.error("Invalid environment:", parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`));
        return c.json({ error: { code: "misconfigured", message: "Server is misconfigured" } }, 500);
      }
      cachedEnv = parsed.data;
    }
    c.set("env", cachedEnv);
    c.set("deps", deps);
    c.set("db", deps.db(cachedEnv));
    await next();
  });

  // Images are loaded cross-origin by the app (tauri://localhost), so allow cross-origin reads.
  app.use("*", secureHeaders({ crossOriginResourcePolicy: "cross-origin" }));
  app.use(
    "/v1/*",
    cors({
      origin: (origin, c) => {
        const env = (c as unknown as { get(k: "env"): AppEnv["Variables"]["env"] }).get("env");
        const allowed = env.ALLOWED_ORIGINS.split(",").map((s: string) => s.trim()).filter(Boolean);
        return allowed.includes(origin) ? origin : null;
      },
      allowHeaders: ["Authorization", "Content-Type"],
      allowMethods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
      maxAge: 600,
    }),
  );

  app.onError((err, c) => {
    if (err instanceof ApiError) {
      return c.json(
        { error: { code: err.code, message: err.message, details: err.details } },
        err.status,
        err.headers,
      );
    }
    console.error(err);
    return c.json({ error: { code: "internal", message: "Something went wrong" } }, 500);
  });
  app.notFound((c) => c.json({ error: { code: "not_found", message: "Route not found" } }, 404));

  const v1 = new Hono<AppEnv>()
    .get("/health", async (c) => {
      await c.get("db").run(sql`select 1`);
      return c.json({ ok: true, time: c.get("deps").now() });
    })
    .route("/auth", authRoutes)
    .route("/me/presence", presenceRoutes)
    .route("/me", meRoutes)
    .route("/library", libraryRoutes)
    .route("/collections", collectionRoutes)
    .route("/c", sharedCollectionRoutes)
    .route("/", storeRoutes)
    .route("/", socialRoutes)
    .route("/", communityRoutes)
    .route("/", deviceRoutes)
    .route("/", extrasRoutes)
    .route("/creator", creatorRoutes)
    .route("/media", mediaRoutes)
    .route("/admin", adminRoutes);

  app.route("/v1", v1);
  return app;
}
