import { loadConfig } from "./config";
import { applyOptOut, openCollectorDb } from "./db";
import { startCollectorHttp } from "./http";
import { startQuack } from "./quack";
import { relayOnce } from "./relay";

const cfg = loadConfig(process.env);
const db = await openCollectorDb(cfg.duckdbPath);
await applyOptOut(db.connection, cfg.optOut);
await startQuack(db.connection, cfg.quackToken, cfg.quackUri);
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
