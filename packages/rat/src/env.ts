import { join } from "node:path";

type Env = Record<string, string | undefined>;

function fill(env: Env, defaults: Record<string, string>): Record<string, string> {
  const next: Record<string, string> = {};
  for (const [key, value] of Object.entries(env)) {
    if (value !== undefined) next[key] = value;
  }
  for (const [key, value] of Object.entries(defaults)) {
    if (next[key] === undefined) next[key] = value;
  }
  return next;
}

export function collectorEnv(cwd: string, env: Env): Record<string, string> {
  return fill(env, {
    COLLECTOR_DUCKDB_PATH: join(cwd, "collector.duckdb"),
    COLLECTOR_HTTP_HOST: "127.0.0.1",
    COLLECTOR_HTTP_PORT: "7410",
    COLLECTOR_INSTANCE: "local",
    COLLECTOR_QUACK_TOKENS: "local:panel-token",
    COLLECTOR_PANEL_NOTIFY_URLS: "local:http://127.0.0.1:7411/internal/notify",
    COLLECTOR_PANEL_INTERNAL_TOKEN: "panel-token",
  });
}

export function panelEnv(cwd: string, env: Env): Record<string, string> {
  return fill(env, {
    COLLECTOR_DUCKDB_PATH: join(cwd, "collector.duckdb"),
    PANEL_REPO_DIR: cwd,
    PANEL_INSTANCE: "local",
    PANEL_HTTP_HOST: "127.0.0.1",
    PANEL_HTTP_PORT: "7411",
    PANEL_QUACK_TOKEN: "panel-token",
    PANEL_INTERNAL_TOKEN: "panel-token",
  });
}
