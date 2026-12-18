import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadConfig } from "../src/config";
import { applyOptOut, openCollectorDb } from "../src/db";
import { startCollectorHttp } from "../src/http";

async function ingestWithPanel(fetchImpl: typeof fetch) {
  const dir = await mkdtemp(join(tmpdir(), "pa-col-"));
  const cfg = loadConfig({
    COLLECTOR_HTTP_HOST: "127.0.0.1",
    COLLECTOR_HTTP_PORT: "0",
    COLLECTOR_DUCKDB_PATH: join(dir, "collector.duckdb"),
    COLLECTOR_INSTANCE: "roast",
    COLLECTOR_PANEL_NOTIFY_URLS: "roast:http://roast/internal/notify",
  });
  const db = await openCollectorDb(cfg.duckdbPath);
  await applyOptOut(db.connection, cfg.optOut);
  const http = startCollectorHttp(cfg, db, fetchImpl);
  try {
    const started = Date.now();
    const res = await fetch(`${http.url}/v1/track`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        type: "track",
        event: "Signed Up",
        userId: "u1",
        messageId: `m-${crypto.randomUUID()}`,
      }),
    });
    const rows = await db.connection.runAndReadAll(`SELECT event FROM roast.events`);
    return {
      status: res.status,
      ms: Date.now() - started,
      rows: rows.getRowObjectsJS(),
    };
  } finally {
    await http.stop();
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
}

test("ingest succeeds when the panel refuses the notify", async () => {
  const result = await ingestWithPanel((async () => {
    throw new TypeError("connection refused");
  }) as unknown as typeof fetch);
  expect(result.status).toBe(200);
  expect(result.rows).toEqual([{ event: "Signed Up" }]);
});

test("ingest does not wait for a panel that never answers", async () => {
  const result = await ingestWithPanel((() =>
    new Promise<Response>(() => {})) as unknown as typeof fetch);
  expect(result.status).toBe(200);
  expect(result.ms).toBeLessThan(2000);
});
