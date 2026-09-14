import { DuckDBInstance, type DuckDBConnection } from "@duckdb/node-api";

export type PanelDb = {
  connection: DuckDBConnection;
  close(): Promise<void>;
};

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
  const q = opts.quackUri.replace(/'/g, "''");
  const tok = opts.token.replace(/'/g, "''");
  try {
    await connection.run(`ATTACH '${q}' AS collector (TOKEN '${tok}', READ_ONLY)`);
    return;
  } catch {
    if (!opts.filePath) throw new Error("quack attach failed");
    const f = opts.filePath.replace(/'/g, "''");
    await connection.run(`ATTACH '${f}' AS collector (READ_ONLY)`);
  }
}

export async function applyHouseMacros(connection: DuckDBConnection) {
  await connection.run(`
    CREATE OR REPLACE TEMP MACRO identity(uid, aid) AS coalesce(uid, aid);
    CREATE OR REPLACE TEMP MACRO attr(v, k) AS variant_extract(v, k);
  `);
}
