import { DuckDBInstance, type DuckDBConnection } from "@duckdb/node-api";
import schemaSql from "./schema.sql" with { type: "text" };
import triggersSql from "./triggers.sql" with { type: "text" };

export type CollectorDb = {
  instance: DuckDBInstance;
  connection: DuckDBConnection;
  /** Persist writes relay_outbox itself: the relay is on and DuckDB took no triggers. */
  fillsOutbox: boolean;
  close(): Promise<void>;
};

export async function openCollectorDb(path: string, relay = true): Promise<CollectorDb> {
  const instance = await DuckDBInstance.create(path, {
    storage_compatibility_version: "v1.5.0",
  });
  const connection = await instance.connect();
  // Shredded VARIANT row groups crash DuckDB 1.5.x readers and the parquet
  // writer (duckdb/duckdb#21779). Ingest must not stamp this on the file.
  await connection.run("SET variant_minimum_shredding_size = -1");
  await applySchema(connection);
  await migrateInstanceColumn(connection);
  const fillsOutbox = relay && !(await applyTriggers(connection));
  return {
    instance,
    connection,
    fillsOutbox,
    async close() {
      connection.closeSync();
    },
  };
}

export async function applySchema(connection: DuckDBConnection) {
  await connection.run(schemaSql);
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
    await connection.run(triggersSql);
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
