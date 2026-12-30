import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { loadPanelConfig, type PanelConfig } from "./config.ts";
import { bindInstanceCatalog, openPanelDb } from "./db.ts";
import { ensurePanelRepo, repoHead } from "./git.ts";
import { readIndex } from "./cache.ts";
import { refresh, startPanelHttp, type PanelState } from "./http.ts";
import { loadImportMap, trySyncPanelUi } from "./panel_ui.ts";
import { buildPanelPages, buildPanelShell, existingPanelDist, panelDistDir, panelUiDir } from "./ui_dist.ts";
import { startVite } from "./vite.ts";

export function startPanel(env: Record<string, string | undefined> = process.env) {
  const cfg = loadPanelConfig(env);
  const boot = bootPanel(cfg);
  // A failed boot used to leave the process answering 500 forever, because
  // the error is sticky for the lifetime of the process. Exit instead so the
  // orchestrator starts a clean process.
  boot.catch((err) => {
    console.error("panel boot failed:", err instanceof Error ? err.stack ?? err.message : err);
    process.exit(1);
  });
  const http = startPanelHttp(cfg, boot);
  console.log(`panel listening on ${http.url}`);
  return http;
}

async function bootPanel(cfg: PanelConfig): Promise<{ state: PanelState; ui: { vite: Awaited<ReturnType<typeof startVite>> } | { dist: string } }> {
  if (cfg.repoUrl) {
    const ensured = await ensurePanelRepo(cfg.repoRoot, cfg.repoUrl, cfg.repoBranch);
    if (!ensured.ok) {
      // A transient git or DNS failure must not take the panel down: keep
      // serving the checkout already on disk and let the next deploy pull.
      const message = "conflicts" in ensured ? `rebase conflict: ${ensured.conflicts.join(", ")}` : ensured.message;
      console.error(`panel repo sync failed, using ${cfg.repoRoot}: ${message}`);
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
      : { dist: cached ?? (await buildPanelPages(cfg.repoRoot, panelDistDir)) };
  return { state, ui };
}
