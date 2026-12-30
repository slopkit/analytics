import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseStructFields } from "../src/catalog_field.ts";
import { openPanelDb } from "../src/db.ts";
import {
  inferEvents,
  inferMetrics,
} from "../src/infer.ts";
import type { DuckDBConnection } from "@duckdb/node-api";

test("parseStructFields reads names and types at comma depth 0", () => {
  expect(
    parseStructFields(`STRUCT(
  plan VARCHAR,
  amount DECIMAL(10, 2)
)`),
  ).toEqual([
    { key: "plan", type: "VARCHAR" },
    { key: "amount", type: "DECIMAL(10, 2)" },
  ]);
});

async function withInferDb(fn: (connection: DuckDBConnection) => Promise<void>) {
  const dir = await mkdtemp(join(tmpdir(), "pa-infer-"));
  const db = await openPanelDb(join(dir, "panel.duckdb"));
  await db.connection.run(`
    CREATE TABLE events (
      event VARCHAR,
      type VARCHAR,
      timestamp TIMESTAMP,
      properties VARIANT
    );
    CREATE TABLE metrics (
      name VARCHAR,
      time TIMESTAMP,
      attributes VARIANT
    );
  `);
  try {
    await fn(db.connection);
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
}

test("inferEvents marks used vs promoted fields and fills a 14-day series", async () => {
  await withInferDb(async (connection) => {
    await connection.run(`
      INSERT INTO events VALUES
        ('Signed Up', 'track', now() - INTERVAL 1 DAY, '{"plan":"pro","email":"a@b.c"}'::JSON::VARIANT),
        ('Signed Up', 'track', now(), '{"plan":"free"}'::JSON::VARIANT);
    `);
    const catalog = new Map([
      ["Signed Up", "STRUCT(\n  plan VARCHAR,\n  source VARCHAR\n)"],
      ["Legacy Ping", "STRUCT(\n  token VARCHAR\n)"],
    ]);
    const rows = await inferEvents(connection, catalog);
    expect(rows.map((r) => r.event)).toEqual(["Signed Up", "Legacy Ping"]);

    const signed = rows[0]!;
    expect(signed.count).toBe(2);
    expect(signed.series).toHaveLength(14);
    expect(signed.series.reduce((n, p) => n + p.n, 0)).toBe(2);
    expect(signed.fields).toEqual([
      { key: "email", type: "VARCHAR", used: true, promoted: false },
      { key: "plan", type: "VARCHAR", used: true, promoted: true },
      { key: "source", type: "VARCHAR", used: false, promoted: true },
    ]);

    const legacy = rows[1]!;
    expect(legacy.count).toBe(0);
    expect(legacy.series.every((p) => p.n === 0)).toBe(true);
    expect(legacy.fields).toEqual([
      { key: "token", type: "VARCHAR", used: false, promoted: true },
    ]);
  });
});

test("inferEvents names Segment page rows by type when event is null", async () => {
  await withInferDb(async (connection) => {
    await connection.run(`
      INSERT INTO events (event, type, timestamp, properties) VALUES
        (NULL, 'page', now(), '{"path":"/","title":"Home"}'::JSON::VARIANT),
        ('Click', 'track', now(), '{"path":"/"}'::JSON::VARIANT);
    `);
    const rows = await inferEvents(connection);
    expect(rows.map((r) => r.event)).toEqual(["Click", "page"]);
    const page = rows.find((r) => r.event === "page")!;
    expect(page.count).toBe(1);
    expect(page.fields).toEqual([
      { key: "path", type: "VARCHAR", used: true, promoted: false },
      { key: "title", type: "VARCHAR", used: true, promoted: false },
    ]);
  });
});

test("inferMetrics unions attributes with catalog fields", async () => {
  await withInferDb(async (connection) => {
    await connection.run(`
      INSERT INTO metrics VALUES
        ('request.duration', now(), '{"route":"/v1/track"}'::JSON::VARIANT);
    `);
    const catalog = new Map([
      ["request.duration", "STRUCT(\n  route VARCHAR,\n  method VARCHAR\n)"],
    ]);
    const rows = await inferMetrics(connection, catalog);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.name).toBe("request.duration");
    expect(rows[0]!.count).toBe(1);
    expect(rows[0]!.fields).toEqual([
      { key: "method", type: "VARCHAR", used: false, promoted: true },
      { key: "route", type: "VARCHAR", used: true, promoted: true },
    ]);
  });
});
