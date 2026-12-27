import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { DuckDBConnection } from "@duckdb/node-api";
import { buildStructBody, parseStructFields } from "./catalog_field.ts";
import { encodeCatalogStem } from "./catalog_name.ts";

export type StructField = { key: string; type: string };

export type InferField = StructField & {
  used: boolean;
  promoted: boolean;
};

export type InferSeriesPoint = { day: string; n: number };

export type InferEvent = {
  event: string;
  count: number;
  lastSeen: string | null;
  series: InferSeriesPoint[];
  fields: InferField[];
};

export type InferMetric = {
  name: string;
  count: number;
  lastSeen: string | null;
  series: InferSeriesPoint[];
  fields: InferField[];
};

export function structFields(body: string): StructField[] {
  return parseStructFields(body);
}

function keysFromTypeof(vtype: string): string[] {
  const m = vtype.match(/^OBJECT\((.*)\)$/i);
  if (!m) return [];
  return m[1].split(",").map((s) => s.trim()).filter(Boolean);
}

function mergeFields(used: Set<string>, catalogBody: string | undefined): InferField[] {
  const promoted = structFields(catalogBody ?? "");
  const promotedByKey = new Map(promoted.map((f) => [f.key, f]));
  const keys = new Set<string>([...used, ...promoted.map((f) => f.key)]);
  return [...keys]
    .sort((a, b) => a.localeCompare(b))
    .map((key) => {
      const cat = promotedByKey.get(key);
      return {
        key,
        type: cat?.type ?? "VARCHAR",
        used: used.has(key),
        promoted: Boolean(cat),
      };
    });
}

function asDay(value: unknown): string {
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  const s = String(value ?? "");
  return s.length >= 10 ? s.slice(0, 10) : s;
}

function asIso(value: unknown): string | null {
  if (value == null) return null;
  if (value instanceof Date) return value.toISOString();
  return String(value);
}

async function lastDays(connection: DuckDBConnection): Promise<string[]> {
  const reader = await connection.runAndReadAll(`
    SELECT unnest(range(
      current_date - INTERVAL 13 DAY,
      current_date + INTERVAL 1 DAY,
      INTERVAL 1 DAY
    ))::DATE AS day
  `);
  return (reader.getRowObjectsJS() as Array<{ day: unknown }>).map((r) => asDay(r.day));
}

export async function inferEvents(
  connection: DuckDBConnection,
  catalog: Map<string, string> = new Map(),
): Promise<InferEvent[]> {
  const days = await lastDays(connection);
  // Aggregate in DuckDB; returning one row per event would copy the whole
  // table into the Bun heap on every page load.
  const reader = await connection.runAndReadAll(`
    SELECT
      coalesce(nullif(event, ''), type) AS event,
      variant_typeof(properties) AS vt,
      count(*) AS n,
      max(timestamp) AS last_seen
    FROM events
    WHERE coalesce(nullif(event, ''), type) IS NOT NULL
    GROUP BY ALL
  `);
  const used = new Map<string, Set<string>>();
  const counts = new Map<string, number>();
  const lastSeen = new Map<string, string | null>();
  for (const row of reader.getRowObjectsJS() as Array<{
    event: string;
    vt: string;
    n: number | bigint;
    last_seen: unknown;
  }>) {
    const set = used.get(row.event) ?? new Set<string>();
    for (const k of keysFromTypeof(String(row.vt ?? ""))) set.add(k);
    used.set(row.event, set);
    counts.set(row.event, (counts.get(row.event) ?? 0) + Number(row.n));
    const seen = asIso(row.last_seen);
    const previous = lastSeen.get(row.event) ?? null;
    lastSeen.set(row.event, seen && (!previous || seen > previous) ? seen : previous);
  }

  const seriesReader = await connection.runAndReadAll(`
    SELECT coalesce(nullif(event, ''), type) AS event, date_trunc('day', timestamp)::DATE AS day, count(*) AS n
    FROM events
    WHERE coalesce(nullif(event, ''), type) IS NOT NULL
      AND timestamp >= current_date - INTERVAL 13 DAY
    GROUP BY ALL
  `);
  const seriesMap = new Map<string, Map<string, number>>();
  for (const row of seriesReader.getRowObjectsJS() as Array<{
    event: string;
    day: unknown;
    n: number | bigint;
  }>) {
    const byDay = seriesMap.get(row.event) ?? new Map<string, number>();
    byDay.set(asDay(row.day), Number(row.n));
    seriesMap.set(row.event, byDay);
  }

  const names = new Set<string>([...used.keys(), ...catalog.keys()]);
  return [...names]
    .sort((a, b) => (counts.get(b) ?? 0) - (counts.get(a) ?? 0) || a.localeCompare(b))
    .map((event) => {
      const byDay = seriesMap.get(event);
      return {
        event,
        count: counts.get(event) ?? 0,
        lastSeen: lastSeen.get(event) ?? null,
        series: days.map((day) => ({ day, n: byDay?.get(day) ?? 0 })),
        fields: mergeFields(used.get(event) ?? new Set(), catalog.get(event)),
      };
    });
}

export async function inferMetrics(
  connection: DuckDBConnection,
  catalog: Map<string, string> = new Map(),
): Promise<InferMetric[]> {
  const days = await lastDays(connection);
  const reader = await connection.runAndReadAll(`
    SELECT
      name,
      variant_typeof(attributes) AS vt,
      count(*) AS n,
      max(time) AS last_seen
    FROM metrics
    GROUP BY ALL
  `);
  const used = new Map<string, Set<string>>();
  const counts = new Map<string, number>();
  const lastSeen = new Map<string, string | null>();
  for (const row of reader.getRowObjectsJS() as Array<{
    name: string;
    vt: string;
    n: number | bigint;
    last_seen: unknown;
  }>) {
    const set = used.get(row.name) ?? new Set<string>();
    for (const k of keysFromTypeof(String(row.vt ?? ""))) set.add(k);
    used.set(row.name, set);
    counts.set(row.name, (counts.get(row.name) ?? 0) + Number(row.n));
    const seen = asIso(row.last_seen);
    const previous = lastSeen.get(row.name) ?? null;
    lastSeen.set(row.name, seen && (!previous || seen > previous) ? seen : previous);
  }

  const seriesReader = await connection.runAndReadAll(`
    SELECT name, date_trunc('day', time)::DATE AS day, count(*) AS n
    FROM metrics
    WHERE time >= current_date - INTERVAL 13 DAY
    GROUP BY ALL
  `);
  const seriesMap = new Map<string, Map<string, number>>();
  for (const row of seriesReader.getRowObjectsJS() as Array<{
    name: string;
    day: unknown;
    n: number | bigint;
  }>) {
    const byDay = seriesMap.get(row.name) ?? new Map<string, number>();
    byDay.set(asDay(row.day), Number(row.n));
    seriesMap.set(row.name, byDay);
  }

  const names = new Set<string>([...used.keys(), ...catalog.keys()]);
  return [...names]
    .sort((a, b) => (counts.get(b) ?? 0) - (counts.get(a) ?? 0) || a.localeCompare(b))
    .map((name) => {
      const byDay = seriesMap.get(name);
      return {
        name,
        count: counts.get(name) ?? 0,
        lastSeen: lastSeen.get(name) ?? null,
        series: days.map((day) => ({ day, n: byDay?.get(day) ?? 0 })),
        fields: mergeFields(used.get(name) ?? new Set(), catalog.get(name)),
      };
    });
}

export function structBody(keys: Record<string, string>): string {
  return buildStructBody(keys);
}

export function promoteEvent(
  repo: string,
  event: string,
  keys: Record<string, string>,
): string {
  const rel = join("catalog", "events", `${encodeCatalogStem(event)}.struct`);
  const path = join(repo, rel);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${structBody(keys)}\n`);
  return rel;
}

export function promoteMetric(
  repo: string,
  name: string,
  keys: Record<string, string>,
): string {
  const rel = join("catalog", "metrics", `${encodeCatalogStem(name)}.struct`);
  const path = join(repo, rel);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${structBody(keys)}\n`);
  return rel;
}
