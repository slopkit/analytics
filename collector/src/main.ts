import { loadConfig } from "./config";
import { applyOptOut, openCollectorDb } from "./db";
import { startCollectorHttp } from "./http";
import { runOnce } from "./once";
import { startQuack } from "./quack";
import { relayOnce } from "./relay";
import { ensureInstanceSchema } from "./schemas";

if (process.argv.includes("--once")) {
  const stdin = await new Response(Bun.stdin.stream()).text();
  await runOnce({ stdin, env: process.env });
} else {
  await startHttpServer();
}

async function startHttpServer() {
  const cfg = loadConfig(process.env);
  const db = await openCollectorDb(cfg.duckdbPath);
  for (const name of cfg.writeKeys.keys()) {
    await ensureInstanceSchema(db.connection, name);
  }
  if (cfg.writeKeys.size === 0) {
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
}
