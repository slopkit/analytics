import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { loadPanelConfig, type PanelConfig } from "./config";
import { bindInstanceCatalog, openPanelDb } from "./db";
import { ensurePanelRepo, repoHead } from "./git";
import { readIndex } from "./cache";
import { refresh, startPanelHttp, type PanelState } from "./http";
import { loadImportMap, trySyncPanelUi } from "./panel_ui";
import { buildPanelShell, buildPanelUi, existingPanelDist, panelDistDir, panelUiDir } from "./ui_dist";
import { startVite } from "./vite";

export function startPanel(env: Record<string, string | undefined> = process.env) {
  const cfg = loadPanelConfig(env);
  const http = startPanelHttp(cfg, bootPanel(cfg));
  console.log(`panel listening on ${http.url}`);
  return http;
}

async function bootPanel(cfg: PanelConfig): Promise<{ state: PanelState; ui: { vite: Awaited<ReturnType<typeof startVite>> } | { dist: string } }> {
  if (cfg.repoUrl) {
    const ensured = await ensurePanelRepo(cfg.repoRoot, cfg.repoUrl, cfg.repoBranch);
    if (!ensured.ok) {
      const message = "conflicts" in ensured ? `rebase conflict: ${ensured.conflicts.join(", ")}` : ensured.message;
      throw new Error(message);
    }
  }
  mkdirSync(dirname(cfg.panelDuckdbPath), { recursive: true });
  const db = await openPanelDb(cfg.panelDuckdbPath);
  const panelCatalog = await bindInstanceCatalog(db.connection, cfg.instance, {
    quackUri: cfg.quackUri,
    token: cfg.quackToken,
    filePath: cfg.collectorDuckdbPath || undefined,
  });
  const state: PanelState = { cfg, db, panelCatalog, entries: readIndex(cfg.cacheDir) };
  await trySyncPanelUi(cfg.panelUiOrigin ?? "", join(cfg.cacheDir, "panel-ui"), cfg.panelUiToken ?? "");
  if (process.env.PANEL_DEV !== "1" && !loadImportMap(panelUiDir) && !loadImportMap(join(cfg.cacheDir, "panel-ui"))) {
    await buildPanelShell();
  }
  await refresh(state);
  const cached = existingPanelDist(panelDistDir, repoHead(cfg.repoRoot));
  const ui =
    process.env.PANEL_DEV === "1"
      ? { vite: await startVite() }
      : { dist: cached ?? (await buildPanelUi(cfg.repoRoot, panelDistDir)) };
  return { state, ui };
}
