import { describe, expect, it } from "vitest";
import { eq } from "@open-launcher/db/orm";
import { tags } from "@open-launcher/db";
import { PRESET_TAGS, slugify } from "@open-launcher/shared";
import { setup } from "./helpers";

describe("migrations", () => {
  it("create every preset tag (a fresh production database needs them)", async () => {
    const t = await setup();
    const rows = await t.db.select().from(tags).where(eq(tags.isPreset, true));
    expect(rows.map((r) => r.slug).sort()).toEqual(PRESET_TAGS.map((n) => slugify(n)).sort());
  });

  it("set up full-text search", async () => {
    const t = await setup();
    const r = await t.client.execute("SELECT name FROM sqlite_master WHERE name = 'games_fts'");
    expect(r.rows).toHaveLength(1);
  });
});
