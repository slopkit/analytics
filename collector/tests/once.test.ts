import { DuckDBInstance } from "@duckdb/node-api";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, test } from "bun:test";
import { runOnce } from "../src/once.ts";

const dirs: string[] = [];

afterEach(async () => {
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

describe("collector --once", () => {
  test("writes the stdin event locally and posts a sanitized batch", async () => {
    const dir = await mkdtemp(join(tmpdir(), "pa-once-"));
    dirs.push(dir);
    const dbPath = join(dir, "analytics.duckdb");
    const received: unknown[] = [];
    const server = Bun.serve({
      port: 0,
      async fetch(request) {
        received.push({
          auth: request.headers.get("authorization"),
          url: new URL(request.url).pathname,
          body: await request.json(),
        });
        return Response.json({ success: true });
      },
    });
    try {
      const event = {
        eventId: "11111111-1111-4111-8111-111111111111",
        anonymousId: "22222222-2222-4222-8222-222222222222",
        name: "runtime.connected",
        catalogVersion: "1.0.0",
        timestamp: "2026-09-16T03:00:00.000Z",
        properties: { runtimeCategory: "local", durationMs: 12 },
      };
      await runOnce({
        stdin: `${JSON.stringify(event)}\n`,
        env: {
          COLLECTOR_ANALYTICS_DB_PATH: dbPath,
          COLLECTOR_ANALYTICS_INGEST_URL: `http://127.0.0.1:${server.port}/v1/batch`,
          COLLECTOR_ANALYTICS_WRITE_KEY: "test-write-key",
        },
      });

      const db = await DuckDBInstance.create(dbPath);
      const connection = await db.connect();
      const query = await connection.runAndReadAll(
        "select event_id, event_name, properties::VARCHAR as properties from analytics_events",
      );
      const rows = query.getRowObjectsJS() as Array<{
        event_id: string;
        event_name: string;
        properties: string;
      }>;
      connection.closeSync();
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({
        event_id: event.eventId,
        event_name: event.name,
      });
      expect(JSON.parse(rows[0].properties)).toEqual(event.properties);
      expect(received.map((item) => (item as { url: string }).url)).toEqual(["/v1/batch"]);
      expect(received[0]).toMatchObject({
        url: "/v1/batch",
        auth: `Basic ${Buffer.from("test-write-key:").toString("base64")}`,
        body: {
          batch: [
            {
              type: "track",
              event: event.name,
              messageId: event.eventId,
              anonymousId: event.anonymousId,
              timestamp: event.timestamp,
              properties: event.properties,
              context: { catalogVersion: event.catalogVersion },
            },
          ],
        },
      });
    } finally {
      server.stop();
    }
  });

  test("posts metrics to the sibling /v1/metrics path", async () => {
    const dir = await mkdtemp(join(tmpdir(), "pa-once-"));
    dirs.push(dir);
    const dbPath = join(dir, "analytics.duckdb");
    const received: unknown[] = [];
    const server = Bun.serve({
      port: 0,
      async fetch(request) {
        received.push({
          url: new URL(request.url).pathname,
          body: await request.json(),
        });
        return Response.json({ success: true });
      },
    });
    try {
      const event = {
        eventId: "11111111-1111-4111-8111-111111111111",
        anonymousId: "22222222-2222-4222-8222-222222222222",
        name: "agent.pull.completed",
        catalogVersion: "1.0.0",
        timestamp: "2026-09-16T03:00:00.000Z",
        properties: { name: "deepwriter" },
      };
      const metrics = [
        {
          name: "rig.pull.count",
          value: 1,
          unit: "count",
          attributes: { name: "deepwriter" },
          time: event.timestamp,
          messageId: "metric-1",
        },
      ];
      await runOnce({
        stdin: `${JSON.stringify({ event, metrics })}\n`,
        env: {
          COLLECTOR_ANALYTICS_DB_PATH: dbPath,
          COLLECTOR_ANALYTICS_INGEST_URL: `http://127.0.0.1:${server.port}/v1/batch`,
          COLLECTOR_ANALYTICS_WRITE_KEY: "test-write-key",
        },
      });
      expect(received.map((item) => (item as { url: string }).url).sort()).toEqual([
        "/v1/batch",
        "/v1/metrics",
      ]);
      const metricPost = received.find(
        (item) => (item as { url: string }).url === "/v1/metrics",
      ) as { body: { metrics: unknown[] } };
      expect(metricPost.body).toEqual({ metrics });
    } finally {
      server.stop();
    }
  });
});
