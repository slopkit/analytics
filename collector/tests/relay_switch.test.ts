import { describe, expect, spyOn, test } from "bun:test";
import { DuckDBConnection } from "@duckdb/node-api";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadConfig } from "../src/config.ts";
import { openCollectorDb, type CollectorDb } from "../src/db.ts";
import { relayOnce } from "../src/relay.ts";
import { startCollector } from "./helpers.ts";

const T = "1790000000000000000";
const BODIES: Record<string, { path: string; body: unknown }> = {
  events: { path: "/v1/batch", body: { batch: [{ type: "track", event: "E", userId: "u", messageId: "e1" }] } },
  metrics: { path: "/v1/metrics", body: { metrics: [{ name: "n", value: 1, messageId: "m1" }] } },
  otel_spans: {
    path: "/v1/traces",
    body: { resourceSpans: [{ scopeSpans: [{ spans: [{ traceId: "aa", spanId: "bb", startTimeUnixNano: T }] }] }] },
  },
  otel_logs: {
    path: "/v1/logs",
    body: { resourceLogs: [{ scopeLogs: [{ logRecords: [{ timeUnixNano: T, body: { stringValue: "hi" } }] }] }] },
  },
  function_coverage: {
    path: "/v1/coverage",
    body: { coverage: [{ messageId: "c1", file: "a.rs", functions: [{ name: "f", line: 1, column: 1, count: 1 }] }] },
  },
  profile_samples: {
    path: "/v1/profiles",
    body: { profiles: [{ sampleType: "cpu", unit: "nanoseconds", samples: [{ frames: ["main"], value: 1 }] }] },
  },
};

async function sendAll(url: string) {
  for (const { path, body } of Object.values(BODIES)) {
    const res = await fetch(`${url}${path}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    expect(res.status).toBe(200);
  }
}

async function count(db: CollectorDb, table: string) {
  const q = await db.connection.runAndReadAll(`SELECT count(*)::INTEGER AS n FROM ${table}`);
  return (q.getRowObjectsJS()[0] as { n: number }).n;
}

async function outboxPaths(db: CollectorDb) {
  const q = await db.connection.runAndReadAll("SELECT path FROM relay_outbox ORDER BY path");
  return q.getRowObjectsJS().map((r) => (r as { path: string }).path);
}

async function withDbPath(fn: (path: string) => Promise<void>) {
  const dir = await mkdtemp(join(tmpdir(), "pa-relay-"));
  try {
    await fn(join(dir, "collector.duckdb"));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

const allPaths = Object.values(BODIES).map((b) => b.path).sort();

describe("COLLECTOR_RELAY", () => {
  test("0 stores all six tables and leaves the outbox empty", async () => {
    await startCollector({ COLLECTOR_RELAY: "0" }, async ({ url, db }) => {
      await sendAll(url);
      for (const table of Object.keys(BODIES)) expect([table, await count(db, table)]).toEqual([table, 1]);
      expect(await outboxPaths(db)).toEqual([]);
    });
  });

  test("unset fills the outbox from all six tables", async () => {
    await startCollector({}, async ({ url, db }) => {
      await sendAll(url);
      expect(await outboxPaths(db)).toEqual(allPaths);
    });
  });

  test("rows stored before an upstream is set are relayed once it is", async () => {
    await withDbPath(async (path) => {
      await startCollector({ COLLECTOR_DUCKDB_PATH: path }, async ({ url }) => sendAll(url));
      const env = { COLLECTOR_DUCKDB_PATH: path, COLLECTOR_UPSTREAM_URL: "https://global.example" };
      await startCollector(env, async ({ db, cfg }) => {
        const calls: string[] = [];
        await relayOnce({
          connection: db.connection,
          upstreamUrl: cfg.upstreamUrl,
          writeKey: cfg.upstreamWriteKey,
          optOut: cfg.optOut,
          fetchImpl: async (input) => {
            calls.push(new URL(String(input)).pathname);
            return new Response(null, { status: 200 });
          },
        });
        expect(calls.sort()).toEqual(allPaths);
      });
    });
  });

  test("0 keeps the rows already in the outbox", async () => {
    await withDbPath(async (path) => {
      await startCollector({ COLLECTOR_DUCKDB_PATH: path }, async ({ url }) => sendAll(url));
      await startCollector({ COLLECTOR_DUCKDB_PATH: path, COLLECTOR_RELAY: "0" }, async ({ db }) => {
        expect(await outboxPaths(db)).toEqual(allPaths);
      });
    });
  });

  // DuckDB 1.5 rejects the triggers, so look at the SQL: a version that takes
  // them would otherwise fill the outbox behind the switch.
  test.each([
    [true, 1],
    [false, 0],
  ])("relay %p runs the trigger SQL %p times", async (relay, times) => {
    await withDbPath(async (path) => {
      const run = spyOn(DuckDBConnection.prototype, "run");
      try {
        const db = await openCollectorDb(path, relay);
        await db.close();
        expect(run.mock.calls.filter(([sql]) => sql.includes("CREATE TRIGGER"))).toHaveLength(times);
      } finally {
        run.mockRestore();
      }
    });
  });

  test("is on unless it is 0, false or no", () => {
    for (const v of [undefined, "", "1", "true"]) expect(loadConfig({ COLLECTOR_RELAY: v }).relay).toBe(true);
    for (const v of ["0", "false", "No"]) expect(loadConfig({ COLLECTOR_RELAY: v }).relay).toBe(false);
  });

  test("off together with an upstream is refused", () => {
    expect(() =>
      loadConfig({ COLLECTOR_RELAY: "0", COLLECTOR_UPSTREAM_URL: "https://global.example" }),
    ).toThrow("COLLECTOR_RELAY is off but COLLECTOR_UPSTREAM_URL is set");
  });
});
