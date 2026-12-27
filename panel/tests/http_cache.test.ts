import { expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openCollectorDb } from "../../collector/src/db.ts";
import { ensureInstanceSchema } from "../../collector/src/schemas.ts";
import type { CacheEntry } from "../src/cache.ts";
import type { PanelConfig } from "../src/config.ts";
import { bindInstanceCatalog, openPanelDb } from "../src/db.ts";
import { refresh, startPanelHttp, type PanelState } from "../src/http.ts";

async function readyPanel(dir: string) {
  mkdirSync(join(dir, "queries"));
  writeFileSync(join(dir, "queries", "events_counts.sql"), "FROM events SELECT count(*) AS n\n");
  const col = await openCollectorDb(join(dir, "c.duckdb"));
  await col.connection.run(
    `INSERT INTO events (message_id, type, event, user_id, timestamp, received_at, properties, traits, context, instance)
     VALUES ('e1', 'track', 'Signed Up', 'u', now(), now(), '{}'::JSON::VARIANT, '{}'::JSON::VARIANT, '{}'::JSON::VARIANT, 'roast')`,
  );
  await ensureInstanceSchema(col.connection, "roast");
  const panel = await openPanelDb(join(dir, "p.duckdb"));
  const attach = {
    quackUri: "quack:localhost",
    token: "panel-token",
    filePath: join(dir, "c.duckdb"),
  };
  const panelCatalog = await bindInstanceCatalog(panel.connection, "roast", attach);
  const cfg = {
    instance: "roast",
    quackUri: attach.quackUri,
    quackToken: attach.token,
    collectorUrl: "http://127.0.0.1:7410",
    collectorDuckdbPath: attach.filePath,
    panelDuckdbPath: join(dir, "p.duckdb"),
    cacheDir: join(dir, "cache"),
    repoRoot: dir,
    repoUrl: "",
    repoBranch: "main",
    maxBytes: 33_554_432,
    maxRows: 500_000,
    httpHost: "127.0.0.1",
    httpPort: 0,
    internalToken: "test-secret",
  } satisfies PanelConfig;
  const state: PanelState = { cfg, db: panel, panelCatalog, entries: [] };
  await refresh(state);
  const http = startPanelHttp(
    { httpHost: "127.0.0.1", httpPort: 0, internalToken: cfg.internalToken },
    Promise.resolve({ state, ui: { dist: "/tmp/missing-panel-dist" } }),
  );
  return { col, panel, http, state };
}

test("POST /api/cache/refresh rematerializes every named query", async () => {
  const dir = await mkdtemp(join(tmpdir(), "pa-http-refresh-"));
  const { col, panel, http, state } = await readyPanel(dir);
  try {
    const gen = state.entries[0]?.generation;
    const res = await fetch(`${http.url}/api/cache/refresh`, { method: "POST" });
    expect(res.status).toBe(200);
    const body = (await res.json()) as CacheEntry[];
    const counts = body.find((e) => e.name === "events_counts");
    expect(counts?.status).toBe("ok");
    expect(counts?.generation).toBe((gen ?? 0) + 1);
  } finally {
    http.stop();
    await panel.close();
    await col.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("POST /internal/notify acknowledges and refreshes in the background", async () => {
  const dir = await mkdtemp(join(tmpdir(), "pa-http-notify-"));
  const { col, panel, http, state } = await readyPanel(dir);
  try {
    const before = state.entries[0]?.generation ?? 0;
    const res = await fetch(`${http.url}/internal/notify`, {
      method: "POST",
      headers: { "X-Internal-Token": "test-secret" },
    });
    expect(res.status).toBe(202);
    const deadline = Date.now() + 5_000;
    while ((state.entries[0]?.generation ?? 0) <= before && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    expect(state.entries[0]?.generation ?? 0).toBeGreaterThan(before);
  } finally {
    http.stop();
    await panel.close();
    await col.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("POST /internal/notify rejects a bad token with the same 401 and no refresh", async () => {
  const dir = await mkdtemp(join(tmpdir(), "pa-http-notify-auth-"));
  const { col, panel, http, state } = await readyPanel(dir);
  try {
    const before = state.entries[0]?.generation ?? 0;
    const bodies = new Set<string>();
    for (const token of [undefined, "", "wrong", "test-secre", "test-secret-longer"]) {
      const headers = token === undefined ? undefined : { "X-Internal-Token": token };
      const res = await fetch(`${http.url}/internal/notify`, { method: "POST", headers });
      expect(res.status).toBe(401);
      bodies.add(await res.text());
    }
    expect(bodies).toEqual(new Set(["unauthorized"]));
    await new Promise((resolve) => setTimeout(resolve, 1_000));
    expect(state.entries[0]?.generation ?? 0).toBe(before);
  } finally {
    http.stop();
    await panel.close();
    await col.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("POST /api/cache/refresh/:name rematerializes that query", async () => {
  const dir = await mkdtemp(join(tmpdir(), "pa-http-one-"));
  const { col, panel, http } = await readyPanel(dir);
  try {
    const res = await fetch(`${http.url}/api/cache/refresh/events_counts`, { method: "POST" });
    expect(res.status).toBe(200);
    const body = (await res.json()) as CacheEntry[];
    const counts = body.find((e) => e.name === "events_counts");
    expect(counts?.name).toBe("events_counts");
    expect(counts?.status).toBe("ok");
    const missing = await fetch(`${http.url}/api/cache/refresh/nope`, { method: "POST" });
    expect(missing.status).toBe(404);
  } finally {
    http.stop();
    await panel.close();
    await col.close();
    await rm(dir, { recursive: true, force: true });
  }
});
