import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { applyCatalogViews } from "../src/catalog.ts";
import { viewName } from "../src/catalog_name.ts";
import { applyHouseMacros, openPanelDb } from "../src/db.ts";

function query(name: string): string {
  return readFileSync(join(import.meta.dir, "../queries", name), "utf8");
}

test("system event queries name page rows and keep context", async () => {
  const dir = await mkdtemp(join(tmpdir(), "pa-sysq-"));
  const db = await openPanelDb(join(dir, "panel.duckdb"));
  await applyHouseMacros(db.connection);
  await db.connection.run(`
    CREATE TABLE events (
      type VARCHAR,
      event VARCHAR,
      user_id VARCHAR,
      anonymous_id VARCHAR,
      timestamp TIMESTAMP,
      properties VARIANT,
      context VARIANT
    );
    INSERT INTO events VALUES
      ('page', NULL, NULL, 'a1', now(), '{"path":"/"}'::JSON::VARIANT, '{"locale":"en"}'::JSON::VARIANT),
      ('track', 'Click', NULL, 'a1', now() - INTERVAL 1 SECOND, '{"path":"/"}'::JSON::VARIANT, '{}'::JSON::VARIANT);
  `);
  try {
    const counts = (
      await db.connection.runAndReadAll(query("events_counts.sql"))
    ).getRowObjectsJS() as Array<{ event: string; n: number | bigint }>;
    expect(counts.map((r) => r.event)).toEqual(["Click", "page"]);

    const daily = (
      await db.connection.runAndReadAll(query("events_daily.sql"))
    ).getRowObjectsJS() as Array<{ event: string }>;
    expect(daily.map((r) => r.event).sort()).toEqual(["Click", "page"]);

    const log = (
      await db.connection.runAndReadAll(query("events_log.sql"))
    ).getRowObjectsJS() as Array<{
      event: string | null;
      type: string;
      context: unknown;
    }>;
    expect(log[0]).toMatchObject({ type: "page", event: "page" });
    expect(log[0]?.context).toEqual({ locale: "en" });
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("metrics_values is newest first and keeps attributes", async () => {
  const dir = await mkdtemp(join(tmpdir(), "pa-sysq-"));
  const db = await openPanelDb(join(dir, "panel.duckdb"));
  await db.connection.run(`
    CREATE TABLE metrics (
      name VARCHAR,
      time TIMESTAMP,
      value DOUBLE,
      unit VARCHAR,
      attributes VARIANT
    );
    INSERT INTO metrics VALUES
      ('old.point', now() - INTERVAL 1 HOUR, 1, 'ms', '{"path":"/old"}'::JSON::VARIANT),
      ('web.scroll.depth', now(), 1200, 'ms', '{"path":"/","percent":40}'::JSON::VARIANT);
  `);
  try {
    const rows = (
      await db.connection.runAndReadAll(query("metrics_values.sql"))
    ).getRowObjectsJS() as Array<{
      name: string;
      attributes: unknown;
    }>;
    expect(rows.map((r) => r.name)).toEqual(["web.scroll.depth", "old.point"]);
    const attrs = rows[0]?.attributes as { path: string; percent: number | bigint };
    expect(attrs.path).toBe("/");
    expect(Number(attrs.percent)).toBe(40);
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("catalog event view includes Segment page rows", async () => {
  const dir = await mkdtemp(join(tmpdir(), "pa-cat-"));
  const db = await openPanelDb(join(dir, "panel.duckdb"));
  await db.connection.run(`
    CREATE TABLE events (
      type VARCHAR,
      event VARCHAR,
      properties VARIANT
    );
    INSERT INTO events VALUES
      ('page', NULL, '{"path":"/"}'::JSON::VARIANT),
      ('track', 'Click', '{"path":"/x"}'::JSON::VARIANT);
  `);
  try {
    await applyCatalogViews(db.connection, {
      events: new Map([["page", "STRUCT(path VARCHAR)"]]),
      metrics: new Map(),
    });
    const rows = (
      await db.connection.runAndReadAll(
        `SELECT properties.path AS path FROM ${viewName("event", "page")}`,
      )
    ).getRowObjectsJS() as Array<{ path: string }>;
    expect(rows).toEqual([{ path: "/" }]);
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});
