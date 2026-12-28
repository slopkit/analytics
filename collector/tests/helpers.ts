import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadConfig, type CollectorConfig } from "../src/config.ts";
import { applyOptOut, openCollectorDb, type CollectorDb } from "../src/db.ts";
import { startCollectorHttp } from "../src/http.ts";

export async function withTempDb(fn: (db: CollectorDb) => Promise<void>) {
  const dir = await mkdtemp(join(tmpdir(), "pa-col-"));
  const db = await openCollectorDb(join(dir, "collector.duckdb"));
  try {
    await fn(db);
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
}

export async function startCollector(
  env: Record<string, string>,
  fn: (ctx: { url: string; db: CollectorDb; cfg: CollectorConfig }) => Promise<void>,
) {
  const dir = await mkdtemp(join(tmpdir(), "pa-col-"));
  const cfg = loadConfig({
    COLLECTOR_HTTP_HOST: "127.0.0.1",
    COLLECTOR_HTTP_PORT: "0",
    COLLECTOR_DUCKDB_PATH: join(dir, "collector.duckdb"),
    ...env,
  });
  const db = await openCollectorDb(cfg.duckdbPath, cfg.relay);
  await applyOptOut(db.connection, cfg.optOut);
  const http = startCollectorHttp(cfg, db);
  try {
    await fn({ url: http.url, db, cfg });
  } finally {
    await http.stop();
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
}
