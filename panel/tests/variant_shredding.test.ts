import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openCollectorDb } from "../../collector/src/db.ts";
import { openPanelDb } from "../src/db.ts";

async function shreddingSize(connection: { runAndReadAll: (sql: string) => Promise<any> }) {
  const reader = await connection.runAndReadAll(
    "SELECT value FROM duckdb_settings() WHERE name = 'variant_minimum_shredding_size'",
  );
  return (reader.getRowObjectsJS()[0] as { value: string }).value;
}

test("panel and collector never shred VARIANT row groups", async () => {
  const dir = await mkdtemp(join(tmpdir(), "pa-variant-"));
  const panel = await openPanelDb(join(dir, "p.duckdb"));
  const collector = await openCollectorDb(join(dir, "c.duckdb"));
  try {
    expect(await shreddingSize(panel.connection)).toBe("-1");
    expect(await shreddingSize(collector.connection)).toBe("-1");
  } finally {
    await panel.close();
    await collector.close();
    await rm(dir, { recursive: true, force: true });
  }
});
