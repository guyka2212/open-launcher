// Prints row counts for the main tables in the configured database (no row data).
import { createClient } from "@libsql/client";
import { loadDbEnv } from "../src/env";

const env = loadDbEnv();
const client = createClient({ url: env.url, authToken: env.authToken });
for (const t of ["games", "users", "tags", "reviews", "library_entries"]) {
  const r = await client.execute(`SELECT count(*) AS n, sum(id LIKE 'seed_%') AS seed FROM ${t === "library_entries" ? "(SELECT game_id AS id FROM library_entries)" : t}`);
  console.log(t.padEnd(16), "total", r.rows[0]?.n, " demo", r.rows[0]?.seed ?? 0);
}
const g = await client.execute("SELECT min(created_at) AS first, max(created_at) AS last FROM games WHERE id LIKE 'seed_%'");
const f = g.rows[0];
if (f?.first) console.log("demo games created", new Date(Number(f.first)).toISOString(), "to", new Date(Number(f.last)).toISOString());
client.close();
