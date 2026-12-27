import { existsSync, unlinkSync } from "node:fs";
import { DuckDBInstance, type DuckDBConnection } from "@duckdb/node-api";
import { assertInstanceName } from "./instance.ts";

export type PanelDb = {
  connection: DuckDBConnection;
  close(): Promise<void>;
};

const panelLocks = new WeakMap<PanelDb, Promise<unknown>>();

// DuckDB's node API does not allow concurrent statements on one connection.
// Refresh and the read endpoints share this connection, so every statement
// goes through one queue. Without it, a notify refresh can DETACH _src under
// a running query and leave the server stuck on "Catalog _src does not exist".
export function withPanelLock<T>(db: PanelDb, fn: () => Promise<T>): Promise<T> {
  const previous = panelLocks.get(db) ?? Promise.resolve();
  const run = previous.then(fn, fn);
  panelLocks.set(db, run.then(() => undefined, () => undefined));
  return run;
}

export function quackUriWithToken(uri: string, token: string): string {
  const separator = uri.includes("?") ? "&" : "?";
  return `${uri}${separator}token=${encodeURIComponent(token)}`;
}

export function quackHostIsLoopback(uri: string): boolean {
  const rest = uri.replace(/^quack:\/\//, "").replace(/^quack:/, "");
  const host = rest.startsWith("[")
    ? (rest.match(/^(\[[^\]]+\])/)?.[1] ?? "")
    : (rest.split(":")[0] ?? "");
  return host === "localhost" || host === "127.0.0.1" || host === "::1" || host === "[::1]";
}

export function isStaleDuckdbLock(message: string): boolean {
  return message.includes("Conflicting lock is held in PID 0");
}

async function createPanelDb(path: string): Promise<PanelDb> {
  const instance = await DuckDBInstance.create(path, {
    storage_compatibility_version: "v1.5.0",
  });
  const connection = await instance.connect();
  // DuckDB 1.5.x shreds VARIANT row groups at 30k rows and then crashes
  // queries and the parquet writer over them (duckdb/duckdb#21779). The
  // panel copied the collector's events table past that threshold and died
  // on every boot. Keep panel copies unshredded.
  await connection.run("SET variant_minimum_shredding_size = -1");
  await connection.run("CREATE SCHEMA IF NOT EXISTS cache");
  return {
    connection,
    async close() {
      connection.closeSync();
    },
  };
}

function removePanelDbFiles(path: string) {
  for (const file of [path, `${path}.wal`]) {
    if (existsSync(file)) unlinkSync(file);
  }
}

export async function openPanelDb(path: string): Promise<PanelDb> {
  try {
    return await createPanelDb(path);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    if (!isStaleDuckdbLock(message)) throw err;
    removePanelDbFiles(path);
    return await createPanelDb(path);
  }
}

export async function attachCollector(
  connection: DuckDBConnection,
  opts: {
    quackUri: string;
    token: string;
    filePath?: string;
    attachAttempts?: number;
    attachDelayMs?: number;
  },
  alias = "_src",
) {
  try {
    await connection.run("LOAD quack");
  } catch {
    try {
      await connection.run("INSTALL quack; LOAD quack");
    } catch {
      /* file attach fallback below */
    }
  }
  const q = quackUriWithToken(opts.quackUri, opts.token).replace(/'/g, "''");
  const tok = opts.token.replace(/'/g, "''");
  const ssl = quackHostIsLoopback(opts.quackUri) ? "" : ", DISABLE_SSL true";
  const attempts = Math.max(1, opts.attachAttempts ?? (opts.filePath ? 1 : 90));
  const delayMs = opts.attachDelayMs ?? (opts.filePath ? 0 : 2_000);
  let lastErr: unknown;
  for (let i = 0; i < attempts; i++) {
    try {
      await connection.run(`ATTACH '${q}' AS ${alias} (TOKEN '${tok}', READ_ONLY${ssl})`);
      return;
    } catch (err) {
      lastErr = err;
      if (i + 1 < attempts && delayMs > 0) {
        await new Promise((resolve) => setTimeout(resolve, delayMs));
      }
    }
  }
  if (!opts.filePath) {
    const detail = lastErr instanceof Error ? lastErr.message : String(lastErr);
    throw new Error(`quack attach failed: ${detail}`);
  }
  const f = opts.filePath.replace(/'/g, "''");
  await connection.run(`ATTACH '${f}' AS ${alias} (READ_ONLY)`);
}

export async function bindInstanceCatalog(
  connection: DuckDBConnection,
  instance: string,
  opts: { quackUri: string; token: string; filePath?: string },
): Promise<string> {
  const normalizedInstance = assertInstanceName(instance);
  const catalog = (
    await connection.runAndReadAll("SELECT current_database() AS d")
  ).getRowObjectsJS()[0] as { d: string };
  await attachCollector(connection, opts, "_src");
  await connection.run(`ATTACH ':memory:' AS ${normalizedInstance}`);
  await connection.run(`CREATE SCHEMA ${normalizedInstance}.collector`);
  for (const table of ["events", "metrics", "otel_spans", "otel_logs"]) {
    await connection.run(
      `CREATE VIEW ${normalizedInstance}.collector.${table} AS SELECT * FROM _src.${normalizedInstance}.${table}`,
    );
  }
  await connection.run(`USE ${normalizedInstance}.collector`);
  return catalog.d;
}

async function sourceIsLive(connection: DuckDBConnection, instance: string): Promise<boolean> {
  try {
    await connection.run(`SELECT 1 FROM _src.${assertInstanceName(instance)}.events LIMIT 0`);
    return true;
  } catch {
    return false;
  }
}

export async function reattachCollector(
  connection: DuckDBConnection,
  opts: {
    quackUri: string;
    token: string;
    filePath?: string;
    attachAttempts?: number;
    attachDelayMs?: number;
  },
  instance?: string,
) {
  // A refresh does not need a fresh attach when the old one still answers.
  // Detaching first is what erased _src when the collector was down. A local
  // file attach is the exception: it must be reopened to see new rows.
  if (!opts.filePath && instance && (await sourceIsLive(connection, instance))) return;
  try {
    await connection.run("DETACH _src");
  } catch {
    /* not attached */
  }
  await attachCollector(
    connection,
    {
      ...opts,
      // Do not hold the only connection for minutes while the collector is
      // restarting; the next notify retries.
      attachAttempts: opts.attachAttempts ?? (opts.filePath ? 1 : 3),
      attachDelayMs: opts.attachDelayMs ?? (opts.filePath ? 0 : 1_000),
    },
    "_src",
  );
}

export async function rebindInstanceSource(
  connection: DuckDBConnection,
  instance: string,
  opts: { quackUri: string; token: string; filePath?: string },
) {
  const normalizedInstance = assertInstanceName(instance);
  for (const table of ["events", "metrics", "otel_spans", "otel_logs"]) {
    await connection.run(
      `DROP VIEW IF EXISTS ${normalizedInstance}.collector.${table}`,
    );
  }
  await reattachCollector(connection, opts, normalizedInstance);
  for (const table of ["events", "metrics", "otel_spans", "otel_logs"]) {
    await connection.run(
      `CREATE VIEW ${normalizedInstance}.collector.${table} AS SELECT * FROM _src.${normalizedInstance}.${table}`,
    );
  }
  await connection.run(`USE ${normalizedInstance}.collector`);
}

export async function applyHouseMacros(connection: DuckDBConnection) {
  await connection.run(`
    CREATE OR REPLACE TEMP MACRO identity(uid, aid) AS coalesce(uid, aid);
    CREATE OR REPLACE TEMP MACRO attr(v, k) AS variant_extract(v, k);
  `);
}
