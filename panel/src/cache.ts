import { mkdirSync, renameSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { DuckDBConnection } from "@duckdb/node-api";

export type CacheEntry = {
  name: string;
  generation: number;
  bytes: number;
  rows: number;
  path: string;
};

export function shouldFetch(
  entry: CacheEntry,
  maxBytes: number,
  maxRows: number,
): boolean {
  return entry.bytes <= maxBytes && entry.rows <= maxRows;
}

export function isStreamingMaterializeError(message: string): boolean {
  return message.includes("Multiple streaming scans") || message.includes("streaming scans + CTAS");
}

async function copySqlToParquet(connection: DuckDBConnection, sql: string, dest: string) {
  const escaped = dest.replace(/'/g, "''");
  try {
    await connection.run(`COPY (${sql}) TO '${escaped}' (FORMAT parquet)`);
    return;
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    if (!isStreamingMaterializeError(message)) throw err;
  }
  const reader = await connection.runAndReadAll(sql);
  const jsonPath = `${dest}.json`;
  writeFileSync(
    jsonPath,
    JSON.stringify(reader.getRowObjectsJS(), (_k, v) => (typeof v === "bigint" ? Number(v) : v)),
  );
  const jsonEscaped = jsonPath.replace(/'/g, "''");
  try {
    await connection.run(
      `COPY (SELECT * FROM read_json('${jsonEscaped}', auto_detect=true, format='array')) TO '${escaped}' (FORMAT parquet)`,
    );
  } finally {
    unlinkSync(jsonPath);
  }
}

export const COLLECTOR_TABLES = ["events", "metrics", "otel_spans", "otel_logs"] as const;

const LIVE_SOURCE = /^_src\.[A-Za-z_][A-Za-z0-9_]*$/;

export async function materializeCollectorTables(
  connection: DuckDBConnection,
  panelCatalog: string,
  cacheDir: string,
  liveFrom?: string,
) {
  if (liveFrom !== undefined && !LIVE_SOURCE.test(liveFrom)) {
    throw new Error(`invalid live source ${liveFrom}`);
  }
  mkdirSync(cacheDir, { recursive: true });
  for (const table of COLLECTOR_TABLES) {
    const tmp = join(cacheDir, `.${table}.src.parquet.tmp`);
    const dest = join(cacheDir, `${table}.src.parquet`);
    const source = liveFrom ? `${liveFrom}.${table}` : table;
    await copySqlToParquet(connection, `SELECT * FROM ${source}`, tmp);
    renameSync(tmp, dest);
    const escaped = dest.replace(/'/g, "''");
    await connection.run(
      `CREATE OR REPLACE TABLE "${panelCatalog}".cache.${table}_src AS SELECT * FROM read_parquet('${escaped}')`,
    );
    await connection.run(
      `CREATE OR REPLACE VIEW ${table} AS SELECT * FROM "${panelCatalog}".cache.${table}_src`,
    );
  }
}

export async function materialize(
  connection: DuckDBConnection,
  panelCatalog: string,
  name: string,
  sql: string,
  cacheDir: string,
  generation = 1,
): Promise<CacheEntry> {
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) {
    throw new Error(`invalid cache name ${name}`);
  }
  mkdirSync(cacheDir, { recursive: true });
  const tmp = join(cacheDir, `.${name}.parquet.tmp`);
  const dest = join(cacheDir, `${name}.parquet`);
  const escaped = tmp.replace(/'/g, "''");
  const body = sql.trim().replace(/;+\s*$/, "");
  await copySqlToParquet(connection, body, tmp);
  await connection.run(
    `CREATE OR REPLACE TABLE "${panelCatalog}".cache.${name} AS SELECT * FROM read_parquet('${escaped}')`,
  );
  const count = await connection.runAndReadAll(
    `SELECT count(*) AS n FROM "${panelCatalog}".cache.${name}`,
  );
  const rows = Number((count.getRowObjectsJS()[0] as { n: number }).n);
  renameSync(tmp, dest);
  const bytes = statSync(dest).size;
  return { name, generation, bytes, rows, path: dest };
}

export function writeIndex(cacheDir: string, entries: CacheEntry[]) {
  mkdirSync(cacheDir, { recursive: true });
  writeFileSync(join(cacheDir, "index.json"), JSON.stringify(entries, null, 2));
}
