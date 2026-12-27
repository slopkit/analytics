import { expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openCollectorDb } from "../../collector/src/db.ts";
import { ensureInstanceSchema } from "../../collector/src/schemas.ts";
import { isStreamingMaterializeError, materialize, materializeCollectorTables } from "../src/cache.ts";
import { bindInstanceCatalog, openPanelDb, rebindInstanceSource } from "../src/db.ts";

test("recognizes DuckDB streaming CTAS errors from Quack", () => {
  expect(
    isStreamingMaterializeError(
      "Not implemented Error: Multiple streaming scans or streaming scans + CTAS / insert in the same query are not currently supported",
    ),
  ).toBe(true);
  expect(isStreamingMaterializeError("Binder Error: referenced table")).toBe(false);
});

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

test("a second collector copy sees rows inserted after the first copy", async () => {
  const dir = await mkdtemp(join(tmpdir(), "pa-mat-refresh-"));
  const col = await openCollectorDb(join(dir, "c.duckdb"));
  const panel = await openPanelDb(join(dir, "p.duckdb"));
  try {
    await col.connection.run(
      `INSERT INTO events (message_id, type, event, user_id, timestamp, received_at, properties, traits, context, instance)
       VALUES ('a', 'track', 'A', 'u', now(), now(), '{}'::JSON::VARIANT, '{}'::JSON::VARIANT, '{}'::JSON::VARIANT, 'roast')`,
    );
    await ensureInstanceSchema(col.connection, "roast");
    const attach = {
      quackUri: "quack:localhost",
      token: "panel-token",
      filePath: join(dir, "c.duckdb"),
    };
    const catalog = await bindInstanceCatalog(panel.connection, "roast", attach);
    const cache = join(dir, "cache");
    await materializeCollectorTables(panel.connection, catalog, cache, "_src.roast");
    await col.connection.run(
      `INSERT INTO events (message_id, type, event, user_id, timestamp, received_at, properties, traits, context, instance)
       VALUES ('c', 'track', 'C', 'u', now(), now(), '{}'::JSON::VARIANT, '{}'::JSON::VARIANT, '{}'::JSON::VARIANT, 'roast')`,
    );
    await col.connection.run("CHECKPOINT");
    await rebindInstanceSource(panel.connection, "roast", attach);
    await materializeCollectorTables(panel.connection, catalog, cache, "_src.roast");
    const rows = await panel.connection.runAndReadAll("SELECT event FROM events ORDER BY event");
    expect(rows.getRowObjectsJS().map((row) => row.event)).toEqual(["A", "C"]);
  } finally {
    await panel.close();
    await col.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("collector table copies let a union of two event scans materialize", async () => {
  const dir = await mkdtemp(join(tmpdir(), "pa-mat-union-"));
  const db = await openPanelDb(join(dir, "p.duckdb"));
  try {
    await db.connection.run("CREATE TABLE src_events AS SELECT 'a' AS event UNION ALL SELECT 'b'");
    await db.connection.run("CREATE VIEW events AS SELECT * FROM src_events");
    await db.connection.run("CREATE VIEW metrics AS SELECT 'm' AS name WHERE false");
    await db.connection.run("CREATE VIEW otel_spans AS SELECT 1 AS n WHERE false");
    await db.connection.run("CREATE VIEW otel_logs AS SELECT 1 AS n WHERE false");
    const catalog = (
      (await db.connection.runAndReadAll("SELECT current_database() AS d")).getRowObjectsJS()[0] as {
        d: string;
      }
    ).d;
    await materializeCollectorTables(db.connection, catalog, join(dir, "cache"));
    const entry = await materialize(
      db.connection,
      catalog,
      "failure_rates",
      `WITH attempts AS (
         SELECT 'pull' AS operation, count(*) AS n FROM events WHERE event = 'a'
         UNION ALL
         SELECT 'session', count(*) FROM events WHERE event = 'b'
       )
       SELECT * FROM attempts`,
      join(dir, "cache"),
    );
    expect(entry.rows).toBe(2);
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("copies only the collector tables a query named", async () => {
  const dir = await mkdtemp(join(tmpdir(), "pa-mat-subset-"));
  const db = await openPanelDb(join(dir, "p.duckdb"));
  try {
    await db.connection.run("CREATE TABLE src_events AS SELECT 'a' AS event");
    await db.connection.run("CREATE TABLE src_metrics AS SELECT 'm' AS name");
    await db.connection.run("CREATE VIEW events AS SELECT * FROM src_events");
    await db.connection.run("CREATE VIEW metrics AS SELECT * FROM src_metrics");
    await db.connection.run("CREATE VIEW otel_spans AS SELECT 1 AS n WHERE false");
    await db.connection.run("CREATE VIEW otel_logs AS SELECT 1 AS n WHERE false");
    const catalog = (
      (await db.connection.runAndReadAll("SELECT current_database() AS d")).getRowObjectsJS()[0] as {
        d: string;
      }
    ).d;
    const cache = join(dir, "cache");
    await materializeCollectorTables(db.connection, catalog, cache, undefined, ["events"]);
    expect(existsSync(join(cache, "events.src.parquet"))).toBe(true);
    expect(existsSync(join(cache, "metrics.src.parquet"))).toBe(false);
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});
