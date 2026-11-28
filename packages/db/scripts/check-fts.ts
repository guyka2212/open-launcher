// Verifies the connected Turso database supports FTS5 (creates and drops a temp table).
import { createClient } from "@libsql/client";
import { loadDbEnv } from "../src/env";

const env = loadDbEnv();
const client = createClient({ url: env.url, authToken: env.authToken });
try {
  await client.execute("CREATE VIRTUAL TABLE IF NOT EXISTS __fts_probe USING fts5(body)");
  await client.execute("INSERT INTO __fts_probe(body) VALUES ('open launcher')");
  const r = await client.execute("SELECT count(*) AS n FROM __fts_probe WHERE __fts_probe MATCH 'launch*'");
  console.log("FTS5 supported, probe matches:", r.rows[0]?.n);
} catch (e) {
  console.error("FTS5 NOT supported:", (e as Error).message);
  process.exitCode = 1;
} finally {
  await client.execute("DROP TABLE IF EXISTS __fts_probe");
  client.close();
}
