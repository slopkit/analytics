import type { FetchLike } from "./fetch_like.ts";
import { DuckDBInstance } from "@duckdb/node-api";
import { metricsIngestUrl, parseOnceInput } from "./once-input.ts";

export { metricsIngestUrl, parseOnceInput };
export type { OnceEvent, OnceMetric } from "./once-input.ts";

export async function runOnce(opts: {
  stdin: string;
  env: Record<string, string | undefined>;
  fetchImpl?: FetchLike;
}): Promise<void> {
  const { event, metrics } = parseOnceInput(opts.stdin);
  const dbPath = opts.env.COLLECTOR_ANALYTICS_DB_PATH;
  if (!dbPath) throw new Error("COLLECTOR_ANALYTICS_DB_PATH is required");

  const instance = await DuckDBInstance.create(dbPath);
  const connection = await instance.connect();
  try {
    await connection.run(`
      create table if not exists analytics_events (
        event_id varchar,
        event_name varchar,
        event_timestamp varchar,
        catalog_version varchar,
        properties json,
        insertion_sequence integer
      )
    `);
    const next = await connection.runAndReadAll(
      "select coalesce(max(insertion_sequence), 0) + 1 as n from analytics_events",
    );
    const sequence = Number((next.getRowObjectsJS()[0] as { n: number }).n);
    const stmt = await connection.prepare(
      "insert into analytics_events values ($1, $2, $3, $4, $5, $6)",
    );
    stmt.bindVarchar(1, event.eventId);
    stmt.bindVarchar(2, event.name);
    stmt.bindVarchar(3, event.timestamp);
    stmt.bindVarchar(4, event.catalogVersion);
    stmt.bindVarchar(5, JSON.stringify(event.properties ?? {}));
    stmt.bindInteger(6, sequence);
    await stmt.run();
  } finally {
    connection.closeSync();
  }

  const ingestUrl = opts.env.COLLECTOR_ANALYTICS_INGEST_URL;
  if (!ingestUrl) return;
  const writeKey = opts.env.COLLECTOR_ANALYTICS_WRITE_KEY ?? "";
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (writeKey) {
    headers.authorization = `Basic ${Buffer.from(`${writeKey}:`).toString("base64")}`;
  }
  const fetchImpl = opts.fetchImpl ?? fetch;
  try {
    await fetchImpl(ingestUrl, {
      method: "POST",
      headers,
      body: JSON.stringify({
        batch: [
          {
            type: "track",
            event: event.name,
            messageId: event.eventId,
            anonymousId: event.anonymousId,
            timestamp: event.timestamp,
            properties: event.properties ?? {},
            context: { catalogVersion: event.catalogVersion },
          },
        ],
      }),
      signal: AbortSignal.timeout(2_000),
    });
  } catch {
    // Local write already succeeded; uplink must not fail --once.
  }
  if (metrics.length === 0) return;
  try {
    await fetchImpl(metricsIngestUrl(ingestUrl), {
      method: "POST",
      headers,
      body: JSON.stringify({ metrics }),
      signal: AbortSignal.timeout(2_000),
    });
  } catch {
    // Metrics uplink is best-effort, same as the event batch.
  }
}
