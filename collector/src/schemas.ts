import type { DuckDBConnection } from "@duckdb/node-api";
import { assertInstanceName } from "./instance";

const TABLES = ["events", "metrics", "otel_spans", "otel_logs"] as const;

export async function ensureInstanceSchema(
  connection: DuckDBConnection,
  instance: string,
) {
  assertInstanceName(instance);
  const ident = instance; // already safe
  await connection.run(`CREATE SCHEMA IF NOT EXISTS ${ident}`);
  for (const table of TABLES) {
    if (instance === "root") {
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
