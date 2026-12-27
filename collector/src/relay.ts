import type { FetchLike } from "./fetch_like.ts";
import type { DuckDBConnection } from "@duckdb/node-api";

export async function relayOnce(args: {
  connection: DuckDBConnection;
  upstreamUrl: string;
  writeKey: string;
  optOut: boolean;
  fetchImpl?: FetchLike;
}): Promise<{ posted: number }> {
  if (args.optOut || args.upstreamUrl === "") return { posted: 0 };
  const fetchImpl = args.fetchImpl ?? fetch;
  const reader = await args.connection.runAndReadAll(`
    SELECT message_id, path, body::JSON AS body
    FROM relay_outbox
    WHERE relay_state = 'pending'
  `);
  const rows = reader.getRowObjectsJS() as Array<{
    message_id: string;
    path: string;
    body: unknown;
  }>;
  let posted = 0;
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (args.writeKey) {
    headers.authorization = `Basic ${Buffer.from(`${args.writeKey}:`).toString("base64")}`;
  }
  for (const row of rows) {
    const res = await fetchImpl(`${args.upstreamUrl}${row.path}`, {
      method: "POST",
      headers,
      body: typeof row.body === "string" ? row.body : JSON.stringify(row.body),
    });
    if (res.ok) {
      const stmt = await args.connection.prepare(
        `UPDATE relay_outbox SET relay_state = 'sent' WHERE message_id = $1`,
      );
      stmt.bindVarchar(1, row.message_id);
      await stmt.run();
      posted++;
    }
  }
  return { posted };
}
