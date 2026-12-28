import { loadConfig } from "./config.ts";
import { applyOptOut, openCollectorDb } from "./db.ts";
import { startCollectorHttp } from "./http.ts";
import { startQuack } from "./quack.ts";
import { relayOnce } from "./relay.ts";
import { ensureInstanceSchema } from "./schemas.ts";

/**
 * Answers while the database opens: `/health` is 200 so the liveness probe
 * does not kill a start that is replaying a large WAL, and everything else
 * is 503 with Retry-After, which the SDKs retry. Push gives a component one
 * health path for both probes and no startup probe.
 */
export function startStartingHttp(host: string, port: number) {
  const server = Bun.serve({
    hostname: host,
    port,
    fetch(req) {
      if (new URL(req.url).pathname === "/health") return new Response("starting");
      return new Response("starting", { status: 503, headers: { "retry-after": "30" } });
    },
  });
  return {
    port: server.port,
    stop() {
      server.stop(true);
    },
  };
}

export async function startCollector(env: Record<string, string | undefined> = process.env) {
  const cfg = loadConfig(env);
  const starting = startStartingHttp(cfg.httpHost, cfg.httpPort);
  console.log(`collector starting: opening ${cfg.duckdbPath}`);
  const opened = Date.now();
  let db;
  try {
    db = await openCollectorDb(cfg.duckdbPath, cfg.relay);
  } finally {
    starting.stop();
  }
  console.log(`collector: database open in ${Date.now() - opened} ms`);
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
