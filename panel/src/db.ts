import { DuckDBInstance, type DuckDBConnection } from "@duckdb/node-api";
import { assertInstanceName } from "./instance";

export type PanelDb = {
  connection: DuckDBConnection;
  close(): Promise<void>;
};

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

export async function openPanelDb(path: string): Promise<PanelDb> {
  const instance = await DuckDBInstance.create(path, {
    storage_compatibility_version: "v1.5.0",
  });
  const connection = await instance.connect();
  await connection.run("CREATE SCHEMA IF NOT EXISTS cache");
  return {
    connection,
    async close() {
      connection.closeSync();
    },
  };
}

export async function attachCollector(
  connection: DuckDBConnection,
  opts: { quackUri: string; token: string; filePath?: string },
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
  try {
    await connection.run(`ATTACH '${q}' AS ${alias} (TOKEN '${tok}', READ_ONLY${ssl})`);
    return;
  } catch (err) {
    if (!opts.filePath) {
      const detail = err instanceof Error ? err.message : String(err);
      throw new Error(`quack attach failed: ${detail}`);
    }
    const f = opts.filePath.replace(/'/g, "''");
    await connection.run(`ATTACH '${f}' AS ${alias} (READ_ONLY)`);
  }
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

export async function applyHouseMacros(connection: DuckDBConnection) {
  await connection.run(`
    CREATE OR REPLACE TEMP MACRO identity(uid, aid) AS coalesce(uid, aid);
    CREATE OR REPLACE TEMP MACRO attr(v, k) AS variant_extract(v, k);
  `);
}
