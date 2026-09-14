import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { loadPanelConfig } from "./config";
import { attachCollector, openPanelDb } from "./db";
import { refresh, startPanelHttp, type PanelState } from "./http";
import { startVite } from "./vite";

const cfg = loadPanelConfig(process.env);
mkdirSync(dirname(cfg.panelDuckdbPath), { recursive: true });
const db = await openPanelDb(cfg.panelDuckdbPath);
await attachCollector(db.connection, {
  quackUri: cfg.quackUri,
  token: cfg.quackToken,
  filePath: cfg.collectorDuckdbPath || undefined,
});
const state: PanelState = { cfg, db, entries: [] };
await refresh(state);
const vite = await startVite();
const http = startPanelHttp(state, vite);
console.log(`panel listening on ${http.url}`);
