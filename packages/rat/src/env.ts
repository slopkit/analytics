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
  });
}

/** The environment gawk runs in. `RAT_QUACK_TOKEN` is the template's tokenRef. */
export function panelEnv(env: Env): Record<string, string> {
  const next = fill(env, {
    GAWK_HTTP_HOST: "127.0.0.1",
    GAWK_HTTP_PORT: "7411",
    RAT_QUACK_TOKEN: "panel-token",
  });
  // Set by the installed `rat` script to rat's own DuckDB library, which is not
  // the version gawk carries.
  delete next.LD_LIBRARY_PATH;
  return next;
}
