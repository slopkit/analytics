import type { DuckDBConnection } from "@duckdb/node-api";
import type { CollectorDb } from "./db.ts";
import { optOutOn } from "./db.ts";
import type { EventRow } from "./validate.ts";
import type { MetricRow } from "./metrics_fill.ts";

export type SpanRow = {
  message_id: string;
  trace_id: string;
  span_id: string;
  start_time: Date;
  end_time: Date | null;
  received_at: Date;
  payload: unknown;
};

export type LogRow = {
  message_id: string;
  time: Date;
  received_at: Date;
  payload: unknown;
};

export type CoverageRow = {
  message_id: string;
  time: Date;
  received_at: Date;
  service: string | null;
  trace_id: string | null;
  request_key: string | null;
  scenario: string | null;
  step: string | null;
  file: string;
  function_name: string | null;
  line: number | null;
  col: number | null;
  end_line: number | null;
  end_col: number | null;
  count: number | null;
  granularity: string | null;
  exact: boolean | null;
  language: string | null;
};

export type ProfileRow = {
  message_id: string;
  profile_id: string;
  time: Date;
  received_at: Date;
  service: string | null;
  trace_id: string | null;
  request_key: string | null;
  scenario: string | null;
  step: string | null;
  sample_type: string;
  unit: string;
  period: number | null;
  frames: string[];
  value: number;
};

type StampedEventRow = EventRow & { instance: string };
type StampedMetricRow = MetricRow & { instance: string };
type StampedSpanRow = SpanRow & { instance: string };
type StampedLogRow = LogRow & { instance: string };

async function seen(connection: DuckDBConnection, table: string, id: string) {
  const stmt = await connection.prepare(
    `SELECT 1 FROM ${table} WHERE message_id = $1 LIMIT 1`,
  );
  stmt.bindVarchar(1, id);
  const reader = await stmt.runAndReadAll();
  return reader.getRowObjectsJS().length > 0;
}

function iso(d: Date) {
  return d.toISOString().replace("T", " ").replace("Z", "");
}

async function fillOutbox(
  connection: DuckDBConnection,
  path: string,
  messageId: string,
  receivedAt: Date,
  body: unknown,
) {
  const state = (await optOutOn(connection)) ? "skipped" : "pending";
  const stmt = await connection.prepare(`
    INSERT INTO relay_outbox (message_id, path, body, relay_state, received_at)
    VALUES ($1, $2, $3::JSON::VARIANT, $4, $5)
  `);
  stmt.bindVarchar(1, messageId);
  stmt.bindVarchar(2, path);
  stmt.bindVarchar(3, JSON.stringify(body));
  stmt.bindVarchar(4, state);
  stmt.bindVarchar(5, iso(receivedAt));
  await stmt.run();
}

export async function insertEvents(
  db: CollectorDb,
  rows: StampedEventRow[],
): Promise<{ inserted: number; duplicates: number }> {
  let inserted = 0;
  let duplicates = 0;
  for (const row of rows) {
    if (await seen(db.connection, "events", row.message_id)) {
      duplicates++;
      continue;
    }
    const stmt = await db.connection.prepare(`
      INSERT INTO events
        (message_id, type, event, user_id, anonymous_id, timestamp, received_at, properties, traits, context, instance)
      VALUES
        ($1, $2, $3, $4, $5, $6, $7, $8::JSON::VARIANT, $9::JSON::VARIANT, $10::JSON::VARIANT, $11)
    `);
    stmt.bindVarchar(1, row.message_id);
    stmt.bindVarchar(2, row.type);
    if (row.event == null) stmt.bindNull(3);
    else stmt.bindVarchar(3, row.event);
    if (row.user_id == null) stmt.bindNull(4);
    else stmt.bindVarchar(4, row.user_id);
    if (row.anonymous_id == null) stmt.bindNull(5);
    else stmt.bindVarchar(5, row.anonymous_id);
    stmt.bindVarchar(6, iso(row.timestamp));
    stmt.bindVarchar(7, iso(row.received_at));
    stmt.bindVarchar(8, JSON.stringify(row.properties ?? {}));
    stmt.bindVarchar(9, JSON.stringify(row.traits ?? {}));
    stmt.bindVarchar(10, JSON.stringify(row.context ?? {}));
    stmt.bindVarchar(11, row.instance);
    await stmt.run();
    if (!db.triggersEnabled) {
      await fillOutbox(db.connection, "/v1/batch", row.message_id, row.received_at, {
        batch: [
          {
            type: row.type,
            event: row.event,
            userId: row.user_id,
            anonymousId: row.anonymous_id,
            messageId: row.message_id,
            timestamp: row.timestamp.toISOString(),
            properties: row.properties,
            traits: row.traits,
            context: row.context,
          },
        ],
      });
    }
    inserted++;
  }
  return { inserted, duplicates };
}

export async function insertMetrics(
  db: CollectorDb,
  rows: StampedMetricRow[],
): Promise<{ inserted: number; duplicates: number }> {
  let inserted = 0;
  let duplicates = 0;
  for (const row of rows) {
    if (await seen(db.connection, "metrics", row.message_id)) {
      duplicates++;
      continue;
    }
    const stmt = await db.connection.prepare(`
      INSERT INTO metrics
        (message_id, name, type, unit, attributes, time, received_at, value, count, sum, min, max, buckets, instance)
      VALUES
        ($1, $2, $3, $4, $5::JSON::VARIANT, $6, $7, $8, $9, $10, $11, $12, $13::JSON::VARIANT, $14)
    `);
    stmt.bindVarchar(1, row.message_id);
    stmt.bindVarchar(2, row.name);
    if (row.type == null) stmt.bindNull(3);
    else stmt.bindVarchar(3, row.type);
    if (row.unit == null) stmt.bindNull(4);
    else stmt.bindVarchar(4, row.unit);
    stmt.bindVarchar(5, JSON.stringify(row.attributes ?? {}));
    stmt.bindVarchar(6, iso(row.time));
    stmt.bindVarchar(7, iso(row.received_at));
    stmt.bindDouble(8, row.value);
    stmt.bindBigInt(9, row.count);
    stmt.bindDouble(10, row.sum);
    stmt.bindDouble(11, row.min);
    stmt.bindDouble(12, row.max);
    stmt.bindVarchar(13, JSON.stringify(row.buckets));
    stmt.bindVarchar(14, row.instance);
    await stmt.run();
    if (!db.triggersEnabled) {
      await fillOutbox(db.connection, "/v1/metrics", row.message_id, row.received_at, {
        metrics: [
          {
            name: row.name,
            type: row.type,
            unit: row.unit,
            attributes: row.attributes,
            value: row.value,
            time: row.time.toISOString(),
            messageId: row.message_id,
            count: Number(row.count),
            sum: row.sum,
            min: row.min,
            max: row.max,
            buckets: row.buckets,
          },
        ],
      });
    }
    inserted++;
  }
  return { inserted, duplicates };
}

export async function insertSpans(
  db: CollectorDb,
  rows: StampedSpanRow[],
): Promise<{ inserted: number; duplicates: number }> {
  let inserted = 0;
  let duplicates = 0;
  for (const row of rows) {
    if (await seen(db.connection, "otel_spans", row.message_id)) {
      duplicates++;
      continue;
    }
    const stmt = await db.connection.prepare(`
      INSERT INTO otel_spans
        (message_id, trace_id, span_id, start_time, end_time, received_at, payload, instance)
      VALUES
        ($1, $2, $3, $4, $5, $6, $7::JSON::VARIANT, $8)
    `);
    stmt.bindVarchar(1, row.message_id);
    stmt.bindVarchar(2, row.trace_id);
    stmt.bindVarchar(3, row.span_id);
    stmt.bindVarchar(4, iso(row.start_time));
    if (row.end_time == null) stmt.bindNull(5);
    else stmt.bindVarchar(5, iso(row.end_time));
    stmt.bindVarchar(6, iso(row.received_at));
    stmt.bindVarchar(7, JSON.stringify(row.payload ?? {}));
    stmt.bindVarchar(8, row.instance);
    await stmt.run();
    if (!db.triggersEnabled) {
      await fillOutbox(db.connection, "/v1/traces", row.message_id, row.received_at, {
        resourceSpans: [{ scopeSpans: [{ spans: [row.payload] }] }],
      });
    }
    inserted++;
  }
  return { inserted, duplicates };
}

export async function insertLogs(
  db: CollectorDb,
  rows: StampedLogRow[],
): Promise<{ inserted: number; duplicates: number }> {
  let inserted = 0;
  let duplicates = 0;
  for (const row of rows) {
    if (await seen(db.connection, "otel_logs", row.message_id)) {
      duplicates++;
      continue;
    }
    const stmt = await db.connection.prepare(`
      INSERT INTO otel_logs (message_id, time, received_at, payload, instance)
      VALUES ($1, $2, $3, $4::JSON::VARIANT, $5)
    `);
    stmt.bindVarchar(1, row.message_id);
    stmt.bindVarchar(2, iso(row.time));
    stmt.bindVarchar(3, iso(row.received_at));
    stmt.bindVarchar(4, JSON.stringify(row.payload ?? {}));
    stmt.bindVarchar(5, row.instance);
    await stmt.run();
    if (!db.triggersEnabled) {
      await fillOutbox(db.connection, "/v1/logs", row.message_id, row.received_at, {
        resourceLogs: [{ scopeLogs: [{ logRecords: [row.payload] }] }],
      });
    }
    inserted++;
  }
  return { inserted, duplicates };
}

type Bindable = string | number | boolean | Date | null;

function bindAny(stmt: Awaited<ReturnType<DuckDBConnection["prepare"]>>, i: number, v: Bindable) {
  if (v == null) stmt.bindNull(i);
  else if (v instanceof Date) stmt.bindVarchar(i, iso(v));
  else if (typeof v === "number") stmt.bindDouble(i, v);
  else if (typeof v === "boolean") stmt.bindBoolean(i, v);
  else stmt.bindVarchar(i, v);
}

export async function insertCoverage(
  db: CollectorDb,
  rows: Array<CoverageRow & { instance: string }>,
): Promise<{ inserted: number; duplicates: number }> {
  let inserted = 0;
  let duplicates = 0;
  for (const row of rows) {
    if (await seen(db.connection, "function_coverage", row.message_id)) {
      duplicates++;
      continue;
    }
    const stmt = await db.connection.prepare(`
      INSERT INTO function_coverage
        (message_id, time, received_at, service, trace_id, request_key, scenario, step, file,
         function_name, line, col, end_line, end_col, count, granularity, exact, language, instance)
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11::INTEGER, $12::INTEGER, $13::INTEGER,
              $14::INTEGER, $15::BIGINT, $16, $17, $18, $19)
    `);
    const vals: Bindable[] = [
      row.message_id, row.time, row.received_at, row.service, row.trace_id, row.request_key,
      row.scenario, row.step, row.file, row.function_name, row.line, row.col, row.end_line,
      row.end_col, row.count, row.granularity, row.exact, row.language, row.instance,
    ];
    vals.forEach((v, i) => bindAny(stmt, i + 1, v));
    await stmt.run();
    if (!db.triggersEnabled) {
      await fillOutbox(db.connection, "/v1/coverage", row.message_id, row.received_at, {
        coverage: [
          {
            messageId: row.message_id,
            time: row.time.toISOString(),
            service: row.service,
            traceId: row.trace_id,
            requestKey: row.request_key,
            scenario: row.scenario,
            step: row.step,
            file: row.file,
            granularity: row.granularity,
            exact: row.exact,
            language: row.language,
            functions:
              row.function_name == null
                ? []
                : [
                    {
                      name: row.function_name,
                      line: row.line,
                      column: row.col,
                      endLine: row.end_line,
                      endColumn: row.end_col,
                      count: row.count,
                    },
                  ],
          },
        ],
      });
    }
    inserted++;
  }
  return { inserted, duplicates };
}

export async function insertProfiles(
  db: CollectorDb,
  rows: Array<ProfileRow & { instance: string }>,
): Promise<{ inserted: number; duplicates: number }> {
  let inserted = 0;
  let duplicates = 0;
  for (const row of rows) {
    if (await seen(db.connection, "profile_samples", row.message_id)) {
      duplicates++;
      continue;
    }
    const stmt = await db.connection.prepare(`
      INSERT INTO profile_samples
        (message_id, profile_id, time, received_at, service, trace_id, request_key, scenario, step,
         sample_type, unit, period, frames, value, instance)
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12::BIGINT, $13::JSON::VARIANT, $14::BIGINT, $15)
    `);
    const vals: Bindable[] = [
      row.message_id, row.profile_id, row.time, row.received_at, row.service, row.trace_id,
      row.request_key, row.scenario, row.step, row.sample_type, row.unit, row.period,
      JSON.stringify(row.frames), row.value, row.instance,
    ];
    vals.forEach((v, i) => bindAny(stmt, i + 1, v));
    await stmt.run();
    if (!db.triggersEnabled) {
      await fillOutbox(db.connection, "/v1/profiles", row.message_id, row.received_at, {
        profiles: [
          {
            messageId: row.message_id,
            time: row.time.toISOString(),
            service: row.service,
            traceId: row.trace_id,
            requestKey: row.request_key,
            scenario: row.scenario,
            step: row.step,
            sampleType: row.sample_type,
            unit: row.unit,
            period: row.period,
            samples: [{ frames: row.frames, value: row.value }],
          },
        ],
      });
    }
    inserted++;
  }
  return { inserted, duplicates };
}
