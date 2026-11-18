import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { DuckDBConnection } from "@duckdb/node-api";

export type CacheEntry = {
  name: string;
  generation: number;
  bytes: number;
  rows: number;
  path: string;
  status: "ok" | "error";
  lastAttemptAt: string;
  lastSuccessAt: string | null;
  lastError: string | null;
};

export function cacheEntryFromSuccess(
  _prev: CacheEntry | undefined,
  entry: Pick<CacheEntry, "name" | "generation" | "bytes" | "rows" | "path">,
  now: string,
): CacheEntry {
  return {
    ...entry,
    status: "ok",
    lastAttemptAt: now,
    lastSuccessAt: now,
    lastError: null,
  };
}

export function cacheEntryFromError(
  prev: CacheEntry | undefined,
  name: string,
  error: string,
  now: string,
): CacheEntry {
  return {
    name,
    generation: prev?.generation ?? 0,
    bytes: prev?.bytes ?? 0,
    rows: prev?.rows ?? 0,
    path: prev?.path ?? "",
    status: "error",
    lastAttemptAt: now,
    lastSuccessAt: prev?.lastSuccessAt ?? null,
    lastError: error,
  };
}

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

export type CollectorTable = (typeof COLLECTOR_TABLES)[number];

function walkJson(node: unknown, visit: (o: Record<string, unknown>) => void) {
  if (!node || typeof node !== "object") return;
  if (Array.isArray(node)) {
    for (const item of node) walkJson(item, visit);
    return;
  }
  const o = node as Record<string, unknown>;
  visit(o);
  for (const value of Object.values(o)) walkJson(value, visit);
}

export async function referencedCollectorTables(
  connection: DuckDBConnection,
  sql: string,
): Promise<CollectorTable[]> {
  const escaped = sql.replace(/'/g, "''");
  const reader = await connection.runAndReadAll(`SELECT json_serialize_sql('${escaped}') AS j`);
  const raw = (reader.getRowObjectsJS()[0] as { j: string }).j;
  const ast = JSON.parse(raw) as { error?: boolean };
  if (ast.error) return [];
  const names = new Set<string>();
  walkJson(ast, (o) => {
    if (o.type === "BASE_TABLE" && typeof o.table_name === "string") names.add(o.table_name);
  });
  return COLLECTOR_TABLES.filter((table) => names.has(table));
}

const LIVE_SOURCE = /^_src\.[A-Za-z_][A-Za-z0-9_]*$/;

export async function materializeCollectorTables(
  connection: DuckDBConnection,
  panelCatalog: string,
  cacheDir: string,
  liveFrom?: string,
  tables: readonly CollectorTable[] = COLLECTOR_TABLES,
) {
  if (liveFrom !== undefined && !LIVE_SOURCE.test(liveFrom)) {
    throw new Error(`invalid live source ${liveFrom}`);
  }
  mkdirSync(cacheDir, { recursive: true });
  for (const table of tables) {
    // A unique temp name keeps a leftover process (or a retried refresh) from
    // renaming or removing another run's staging file.
    const tmp = join(cacheDir, `.${table}.src.${randomUUID()}.parquet.tmp`);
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
  const tmp = join(cacheDir, `.${name}.${randomUUID()}.parquet.tmp`);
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
  return cacheEntryFromSuccess(undefined, { name, generation, bytes, rows, path: dest }, new Date().toISOString());
}

export function writeIndex(cacheDir: string, entries: CacheEntry[]) {
  mkdirSync(cacheDir, { recursive: true });
  writeFileSync(join(cacheDir, "index.json"), JSON.stringify(entries, null, 2));
}

function asCacheEntry(raw: unknown): CacheEntry | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  if (typeof o.name !== "string") return null;
  return {
    name: o.name,
    generation: Number(o.generation) || 0,
    bytes: Number(o.bytes) || 0,
    rows: Number(o.rows) || 0,
    path: typeof o.path === "string" ? o.path : "",
    status: o.status === "error" ? "error" : "ok",
    lastAttemptAt: typeof o.lastAttemptAt === "string" ? o.lastAttemptAt : "",
    lastSuccessAt: typeof o.lastSuccessAt === "string" ? o.lastSuccessAt : null,
    lastError: typeof o.lastError === "string" ? o.lastError : null,
  };
}

export function readIndex(cacheDir: string): CacheEntry[] {
  try {
    const raw = JSON.parse(readFileSync(join(cacheDir, "index.json"), "utf8")) as unknown;
    return Array.isArray(raw) ? raw.map(asCacheEntry).filter((e): e is CacheEntry => e !== null) : [];
  } catch {
    return [];
  }
}
