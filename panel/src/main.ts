import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { loadPanelConfig } from "./config";
import { bindInstanceCatalog, openPanelDb } from "./db";
import { refresh, startPanelHttp, type PanelState } from "./http";
import { buildPanelUi, panelDistDir } from "./ui_dist";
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
const ui =
  process.env.PANEL_DEV === "1"
    ? { vite: await startVite() }
    : { dist: await buildPanelUi(cfg.repoRoot, panelDistDir) };
const http = startPanelHttp(state, ui);
console.log(`panel listening on ${http.url}`);
