import { mkdirSync, renameSync, statSync, writeFileSync } from "node:fs";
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
  await connection.run(`COPY (${body}) TO '${escaped}' (FORMAT parquet)`);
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
