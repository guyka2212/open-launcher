import { defineConfig } from "drizzle-kit";
import { loadDbEnv } from "./src/env";

const env = loadDbEnv();

export default defineConfig({
  schema: "./src/schema/index.ts",
  out: "./migrations",
  dialect: "turso",
  dbCredentials: { url: env.url, authToken: env.authToken },
});
