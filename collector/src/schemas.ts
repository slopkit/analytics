import type { DuckDBConnection } from "@duckdb/node-api";
import { assertInstanceName } from "./instance.ts";

const TABLES = [
  "events",
  "metrics",
  "otel_spans",
  "otel_logs",
  "function_coverage",
  "profile_samples",
] as const;

export async function ensureInstanceSchema(
  connection: DuckDBConnection,
  instance: string,
) {
  const ident = assertInstanceName(instance);
  await connection.run(`CREATE SCHEMA IF NOT EXISTS ${ident}`);
  for (const table of TABLES) {
    if (ident === "root") {
      await connection.run(
        `CREATE OR REPLACE VIEW ${ident}.${table} AS SELECT * FROM main.${table}`,
      );
    } else {
      await connection.run(
        `CREATE OR REPLACE VIEW ${ident}.${table} AS SELECT * FROM main.${table} WHERE instance = '${ident}'`,
      );
    }
  }
}
