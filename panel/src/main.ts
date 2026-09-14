import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { loadPanelConfig } from "./config";
import { bindInstanceCatalog, openPanelDb } from "./db";
import { refresh, startPanelHttp, type PanelState } from "./http";
import { startVite } from "./vite";

const cfg = loadPanelConfig(process.env);
mkdirSync(dirname(cfg.panelDuckdbPath), { recursive: true });
const db = await openPanelDb(cfg.panelDuckdbPath);
const panelCatalog = await bindInstanceCatalog(db.connection, cfg.instance, {
  quackUri: cfg.quackUri,
  token: cfg.quackToken,
  filePath: cfg.collectorDuckdbPath || undefined,
});
const state: PanelState = { cfg, db, panelCatalog, entries: [] };
await refresh(state);
const vite = await startVite();
const http = startPanelHttp(state, vite);
console.log(`panel listening on ${http.url}`);
