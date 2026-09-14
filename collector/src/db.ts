import { DuckDBInstance, type DuckDBConnection } from "@duckdb/node-api";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));

export type CollectorDb = {
  instance: DuckDBInstance;
  connection: DuckDBConnection;
  triggersEnabled: boolean;
  close(): Promise<void>;
};

export async function openCollectorDb(path: string): Promise<CollectorDb> {
  const instance = await DuckDBInstance.create(path, {
    storage_compatibility_version: "v1.5.0",
  });
  const connection = await instance.connect();
  await applySchema(connection);
  await migrateInstanceColumn(connection);
  const triggersEnabled = await applyTriggers(connection);
  return {
    instance,
    connection,
    triggersEnabled,
    async close() {
      connection.closeSync();
    },
  };
}

export async function applySchema(connection: DuckDBConnection) {
  await connection.run(readFileSync(join(here, "schema.sql"), "utf8"));
}

export async function migrateInstanceColumn(connection: DuckDBConnection) {
  for (const table of ["events", "metrics", "otel_spans", "otel_logs"]) {
    try {
      await connection.run(`ALTER TABLE ${table} ADD COLUMN instance VARCHAR`);
    } catch {
      /* already present */
    }
    await connection.run(
      `UPDATE ${table} SET instance = 'local' WHERE instance IS NULL`,
    );
  }
}

export async function applyTriggers(connection: DuckDBConnection): Promise<boolean> {
  try {
    await connection.run(readFileSync(join(here, "triggers.sql"), "utf8"));
    return true;
  } catch {
    return false;
  }
}

export async function applyOptOut(connection: DuckDBConnection, optOut: boolean) {
  const stmt = await connection.prepare("UPDATE collector_config SET opt_out = $1");
  stmt.bindBoolean(1, optOut);
  await stmt.run();
}

export async function optOutOn(connection: DuckDBConnection): Promise<boolean> {
  const reader = await connection.runAndReadAll(
    "SELECT opt_out FROM collector_config LIMIT 1",
  );
  const row = reader.getRowObjectsJS()[0] as { opt_out: boolean } | undefined;
  return Boolean(row?.opt_out);
}
