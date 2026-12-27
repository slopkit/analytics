import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "bun:test";
import { loadConfig } from "../src/config.ts";
import { applyOptOut, openCollectorDb } from "../src/db.ts";
import { startCollectorHttp } from "../src/http.ts";
import { withTempDb } from "./helpers.ts";
import { ensureInstanceSchema } from "../src/schemas.ts";

test("roast views filter; root views do not", async () => {
  await withTempDb(async (db) => {
    await db.connection.run(
      `INSERT INTO events (message_id, type, event, user_id, timestamp, received_at, properties, traits, context, instance)
       VALUES
         ('a', 'track', 'A', 'u', now(), now(), '{}'::JSON::VARIANT, '{}'::JSON::VARIANT, '{}'::JSON::VARIANT, 'roast'),
         ('b', 'track', 'B', 'u', now(), now(), '{}'::JSON::VARIANT, '{}'::JSON::VARIANT, '{}'::JSON::VARIANT, 'hurl')`,
    );
    await ensureInstanceSchema(db.connection, "roast");
    await ensureInstanceSchema(db.connection, "root");
    const roast = await db.connection.runAndReadAll(
      `SELECT event FROM roast.events ORDER BY event`,
    );
    expect(roast.getRowObjectsJS().map((r) => r.event)).toEqual(["A"]);
    const root = await db.connection.runAndReadAll(
      `SELECT event FROM root.events ORDER BY event`,
    );
    expect(root.getRowObjectsJS().map((r) => r.event)).toEqual(["A", "B"]);
    const views = await db.connection.runAndReadAll(
      `SELECT table_name
       FROM information_schema.views
       WHERE table_schema = 'roast'
       ORDER BY table_name`,
    );
    expect(views.getRowObjectsJS().map((r) => r.table_name)).toEqual([
      "events",
      "function_coverage",
      "metrics",
      "otel_logs",
      "otel_spans",
      "profile_samples",
    ]);
  });
});

test("dedup retry ensures schema after persist succeeds", async () => {
  const dir = await mkdtemp(join(tmpdir(), "pa-col-"));
  const cfg = loadConfig({
    COLLECTOR_HTTP_HOST: "127.0.0.1",
    COLLECTOR_HTTP_PORT: "0",
    COLLECTOR_DUCKDB_PATH: join(dir, "collector.duckdb"),
    COLLECTOR_INSTANCE: "roast",
    COLLECTOR_PANEL_NOTIFY_URLS:
      "roast:http://roast/internal/notify,root:http://root/internal/notify",
  });
  const db = await openCollectorDb(cfg.duckdbPath);
  await applyOptOut(db.connection, cfg.optOut);
  let calls = 0;
  const hits: string[] = [];
  const fetchImpl = (async (url: string | URL) => {
    hits.push(String(url));
    return new Response(null, { status: 204 });
  }) as unknown as typeof fetch;
  const http = startCollectorHttp(
    cfg,
    db,
    fetchImpl,
    async (connection, instance) => {
      calls++;
      if (calls === 1) throw new Error("schema fail");
      await ensureInstanceSchema(connection, instance);
    },
  );
  const body = {
    type: "track",
    event: "Signed Up",
    userId: "u1",
    messageId: "m-schema-retry",
  };
  try {
    const first = await fetch(`${http.url}/v1/track`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    expect(first.status).toBe(503);
    const retry = await fetch(`${http.url}/v1/track`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    expect(retry.status).toBe(200);
    const view = await db.connection.runAndReadAll(
      `SELECT event FROM roast.events`,
    );
    expect(view.getRowObjectsJS()).toEqual([{ event: "Signed Up" }]);
    expect(calls).toBe(2);
    expect(hits.sort()).toEqual([
      "http://roast/internal/notify",
      "http://root/internal/notify",
    ]);
  } finally {
    await http.stop();
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("successful schema ensure is memoized per instance", async () => {
  const dir = await mkdtemp(join(tmpdir(), "pa-col-"));
  const cfg = loadConfig({
    COLLECTOR_HTTP_HOST: "127.0.0.1",
    COLLECTOR_HTTP_PORT: "0",
    COLLECTOR_DUCKDB_PATH: join(dir, "collector.duckdb"),
    COLLECTOR_INSTANCE: "roast",
  });
  const db = await openCollectorDb(cfg.duckdbPath);
  await applyOptOut(db.connection, cfg.optOut);
  let calls = 0;
  const http = startCollectorHttp(cfg, db, fetch, async (connection, instance) => {
    calls++;
    await ensureInstanceSchema(connection, instance);
  });
  try {
    for (const messageId of ["m-schema-a", "m-schema-b"]) {
      const res = await fetch(`${http.url}/v1/track`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          type: "track",
          event: "Signed Up",
          userId: "u1",
          messageId,
        }),
      });
      expect(res.status).toBe(200);
    }
    expect(calls).toBe(1);
  } finally {
    await http.stop();
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});
