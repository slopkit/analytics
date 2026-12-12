import { loadConfig } from "./config";
import { applyOptOut, openCollectorDb } from "./db";
import { startCollectorHttp } from "./http";
import { startQuack } from "./quack";
import { relayOnce } from "./relay";
import { ensureInstanceSchema } from "./schemas";

export async function startCollector(env: Record<string, string | undefined> = process.env) {
  const cfg = loadConfig(env);
  const db = await openCollectorDb(cfg.duckdbPath);
  for (const { instance } of cfg.writeKeyDigests) {
    await ensureInstanceSchema(db.connection, instance);
  }
  if (cfg.writeKeyDigests.length === 0) {
    await ensureInstanceSchema(db.connection, cfg.defaultInstance);
  }
  await applyOptOut(db.connection, cfg.optOut);
  await startQuack(db.connection, cfg.servedQuackToken, cfg.quackUri);
  const http = startCollectorHttp(cfg, db);
  console.log(`collector listening on ${http.url}`);

  setInterval(() => {
    void relayOnce({
      connection: db.connection,
      upstreamUrl: cfg.upstreamUrl,
      writeKey: cfg.upstreamWriteKey,
      optOut: cfg.optOut,
    }).catch((err) => console.error("relay", err));
  }, cfg.relayIntervalMs);
  return http;
}
