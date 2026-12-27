import { expect, test } from "bun:test";
import { mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openCollectorDb } from "../../collector/src/db.ts";
import { ensureInstanceSchema } from "../../collector/src/schemas.ts";
import type { PanelConfig } from "../src/config.ts";
import { bindInstanceCatalog, openPanelDb } from "../src/db.ts";
import { refresh, type PanelState } from "../src/http.ts";

async function seed(dir: string) {
  mkdirSync(join(dir, "queries"));
  writeFileSync(join(dir, "queries", "events_counts.sql"), "FROM events SELECT event, count(*) AS n GROUP BY ALL\n");
  writeFileSync(join(dir, "queries", "metric_daily.sql"), "FROM metrics SELECT name, count(*) AS n GROUP BY ALL\n");
  const col = await openCollectorDb(join(dir, "c.duckdb"));
  await col.connection.run(
    `INSERT INTO events (message_id, type, event, user_id, timestamp, received_at, properties, traits, context, instance)
     VALUES ('e1', 'track', 'Signed Up', 'u', now(), now(), '{}'::JSON::VARIANT, '{}'::JSON::VARIANT, '{}'::JSON::VARIANT, 'roast')`,
  );
  await col.connection.run(
    `INSERT INTO metrics (message_id, name, type, unit, attributes, time, received_at, value, count, sum, min, max, buckets, instance)
     VALUES ('m1', 'latency', NULL, NULL, '{}'::JSON::VARIANT, now(), now(), 1, 1, 1, 1, 1, '{}'::JSON::VARIANT, 'roast')`,
  );
  await ensureInstanceSchema(col.connection, "roast");
  const panel = await openPanelDb(join(dir, "p.duckdb"));
  const attach = {
    quackUri: "quack:localhost",
    token: "panel-token",
    filePath: join(dir, "c.duckdb"),
  };
  const panelCatalog = await bindInstanceCatalog(panel.connection, "roast", attach);
  const cacheDir = join(dir, "cache");
  const cfg = {
    instance: "roast",
    quackUri: attach.quackUri,
    quackToken: attach.token,
    collectorUrl: "http://127.0.0.1:7410",
    collectorDuckdbPath: attach.filePath,
    panelDuckdbPath: join(dir, "p.duckdb"),
    cacheDir,
    repoRoot: dir,
    repoUrl: "",
    repoBranch: "main",
    maxBytes: 33_554_432,
    maxRows: 500_000,
    httpHost: "127.0.0.1",
    httpPort: 0,
    internalToken: "",
  } satisfies PanelConfig;
  const state: PanelState = { cfg, db: panel, panelCatalog, entries: [] };
  return { col, panel, attach, state };
}

test("refresh all keeps going when one named query fails", async () => {
  const dir = await mkdtemp(join(tmpdir(), "pa-refresh-fail-"));
  const { col, panel, state } = await seed(dir);
  try {
    await refresh(state);
    expect(state.entries.find((e) => e.name === "events_counts")?.status).toBe("ok");
    expect(state.entries.find((e) => e.name === "metric_daily")?.status).toBe("ok");
    writeFileSync(join(dir, "queries", "metric_daily.sql"), "FROM metrics SELECT nope\n");
    await refresh(state);
    const events = state.entries.find((e) => e.name === "events_counts");
    const metrics = state.entries.find((e) => e.name === "metric_daily");
    expect(events?.status).toBe("ok");
    expect(metrics?.status).toBe("error");
    expect(metrics?.lastError).toBeTruthy();
    expect(metrics?.lastSuccessAt).toBeTruthy();
  } finally {
    await panel.close();
    await col.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("overlapping refreshes stay serialized and leave no temp parquet", async () => {
  const dir = await mkdtemp(join(tmpdir(), "pa-refresh-race-"));
  const { col, panel, state } = await seed(dir);
  try {
    await Promise.all([refresh(state), refresh(state), refresh(state, "events_counts")]);
    expect(state.entries.every((e) => e.status === "ok")).toBe(true);
    expect(readdirSync(state.cfg.cacheDir).filter((f) => f.endsWith(".parquet.tmp"))).toEqual([]);
  } finally {
    await panel.close();
    await col.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("refresh one query recopies its tables and picks up new rows", async () => {
  const dir = await mkdtemp(join(tmpdir(), "pa-refresh-one-"));
  const { col, panel, state } = await seed(dir);
  try {
    await refresh(state);
    const before = state.entries.find((e) => e.name === "metric_daily");
    await col.connection.run(
      `INSERT INTO events (message_id, type, event, user_id, timestamp, received_at, properties, traits, context, instance)
       VALUES ('e2', 'track', 'Signed Up', 'u', now(), now(), '{}'::JSON::VARIANT, '{}'::JSON::VARIANT, '{}'::JSON::VARIANT, 'roast')`,
    );
    await col.connection.run("CHECKPOINT");
    await refresh(state, "events_counts");
    const events = await panel.connection.runAndReadAll("SELECT count(*) AS n FROM events");
    expect(Number((events.getRowObjectsJS()[0] as { n: number }).n)).toBe(2);
    const metrics = state.entries.find((e) => e.name === "metric_daily");
    expect(metrics?.generation).toBe(before?.generation);
    const counts = await panel.connection.runAndReadAll(
      `SELECT n FROM "${state.panelCatalog}".cache.events_counts`,
    );
    expect(Number((counts.getRowObjectsJS()[0] as { n: number }).n)).toBe(2);
  } finally {
    await panel.close();
    await col.close();
    await rm(dir, { recursive: true, force: true });
  }
});
