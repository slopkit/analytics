import { assertInstanceName } from "./instance.ts";

export type PanelConfig = {
  instance: string;
  quackUri: string;
  quackToken: string;
  collectorUrl: string;
  collectorDuckdbPath: string;
  panelDuckdbPath: string;
  cacheDir: string;
  repoRoot: string;
  repoUrl: string;
  repoBranch: string;
  maxBytes: number;
  maxRows: number;
  httpHost: string;
  httpPort: number;
  internalToken: string;
  panelUiOrigin?: string;
  panelUiToken?: string;
};

export function loadPanelConfig(env: Record<string, string | undefined>): PanelConfig {
  const repoRoot = env.PANEL_REPO_DIR ?? process.cwd();
  return {
    instance: assertInstanceName(env.PANEL_INSTANCE ?? "local"),
    quackUri: env.PANEL_QUACK_URI ?? "quack:localhost",
    quackToken: env.PANEL_QUACK_TOKEN ?? env.COLLECTOR_QUACK_TOKEN ?? "panel-token",
    collectorUrl: env.PANEL_COLLECTOR_URL ?? "http://127.0.0.1:7410",
    collectorDuckdbPath: env.COLLECTOR_DUCKDB_PATH ?? "",
    panelDuckdbPath: env.PANEL_DUCKDB_PATH ?? `${repoRoot}/data/panel.duckdb`,
    cacheDir: env.PANEL_CACHE_DIR ?? `${repoRoot}/data/cache`,
    repoRoot,
    repoUrl: env.PANEL_REPO_URL ?? "",
    repoBranch: env.PANEL_REPO_BRANCH ?? "main",
    maxBytes: Number(env.PANEL_CACHE_MAX_BYTES ?? 33_554_432),
    maxRows: Number(env.PANEL_CACHE_MAX_ROWS ?? 500_000),
    httpHost: env.PANEL_HTTP_HOST ?? "127.0.0.1",
    httpPort: Number(env.PANEL_HTTP_PORT ?? 7411),
    internalToken: env.PANEL_INTERNAL_TOKEN ?? "",
    panelUiOrigin: env.PANEL_UI_ORIGIN ?? "",
    panelUiToken: env.PANEL_UI_TOKEN ?? "",
  };
}
