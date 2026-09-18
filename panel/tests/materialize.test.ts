import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { materialize } from "../src/cache";
import { openPanelDb } from "../src/db";

test("materialize copies FROM-first SQL to parquet then cache", async () => {
  const dir = await mkdtemp(join(tmpdir(), "pa-mat-"));
  const db = await openPanelDb(join(dir, "p.duckdb"));
  try {
    await db.connection.run("CREATE TABLE t AS SELECT 2 AS n");
    const catalog = (
      (await db.connection.runAndReadAll("SELECT current_database() AS d")).getRowObjectsJS()[0] as {
        d: string;
      }
    ).d;
    const entry = await materialize(db.connection, catalog, "q", "FROM t SELECT n", join(dir, "cache"));
    expect(entry.rows).toBe(1);
    expect(entry.path.endsWith("q.parquet")).toBe(true);
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});
