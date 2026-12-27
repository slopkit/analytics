import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { DuckDBConnection } from "@duckdb/node-api";
import { safeStructSql } from "./catalog_field.ts";
import { decodeCatalogStem, viewName } from "./catalog_name.ts";

export type Catalog = {
  events: Map<string, string>;
  metrics: Map<string, string>;
};

export function loadCatalog(root: string): Catalog {
  const events = new Map<string, string>();
  const metrics = new Map<string, string>();
  for (const [kind, map] of [
    ["events", events],
    ["metrics", metrics],
  ] as const) {
    const dir = join(root, "catalog", kind);
    let files: string[] = [];
    try {
      files = readdirSync(dir);
    } catch {
      continue;
    }
    for (const file of files) {
      if (!file.endsWith(".struct")) continue;
      const stem = file.slice(0, -".struct".length);
      const body = readFileSync(join(dir, file), "utf8")
        .split("\n")
        .filter((l) => !l.trim().startsWith("--"))
        .join("\n")
        .trim();
      map.set(decodeCatalogStem(stem), body);
    }
  }
  return { events, metrics };
}

export function validateCatalog(catalog: Catalog) {
  for (const structSql of catalog.events.values()) safeStructSql(structSql);
  for (const structSql of catalog.metrics.values()) safeStructSql(structSql);
}

export async function applyCatalogViews(connection: DuckDBConnection, catalog: Catalog) {
  const statements: string[] = [];
  for (const [name, structSql] of catalog.events) {
    const view = viewName("event", name);
    statements.push(`
      CREATE OR REPLACE TEMP VIEW ${view} AS
      SELECT * EXCLUDE (properties), properties::${safeStructSql(structSql)} AS properties
      FROM events
      WHERE coalesce(nullif(event, ''), type) = '${name.replace(/'/g, "''")}'
    `);
  }
  for (const [name, structSql] of catalog.metrics) {
    const view = viewName("metric", name);
    statements.push(`
      CREATE OR REPLACE TEMP VIEW ${view} AS
      SELECT * EXCLUDE (attributes), attributes::${safeStructSql(structSql)} AS attributes
      FROM metrics
      WHERE name = '${name.replace(/'/g, "''")}'
    `);
  }
  for (const statement of statements) await connection.run(statement);
}
