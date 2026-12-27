import { describe, expect, test } from "bun:test";
import { startCollector } from "./helpers.ts";

const post = (url: string, path: string, body: unknown) =>
  fetch(`${url}${path}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });

const s = (stringValue: string) => ({ stringValue });
const logRecord = (file: string, key: string, functions: unknown[], extra: object = {}) => ({
  timeUnixNano: "1790000000000000000",
  body: s(JSON.stringify({ functions })),
  attributes: [
    { key: "stalker.signal", value: s("function_coverage") },
    { key: "stalker.request_key", value: s(key) },
    { key: "hunt.scenario", value: s(key.split(",")[0]!.split("=")[1]!) },
    { key: "hunt.step", value: s(key.split(",")[1]!.split("=")[1]!) },
    { key: "code.filepath", value: s(file) },
    { key: "stalker.coverage.granularity", value: s("function") },
    { key: "stalker.coverage.exact", value: { boolValue: true } },
    { key: "service.name", value: s("api") },
  ],
  ...extra,
});
const otlp = (...records: unknown[]) => ({
  resourceLogs: [{ scopeLogs: [{ logRecords: records }] }],
});

describe("function coverage", () => {
  test("S2 log records land in function_coverage, other logs stay logs", async () => {
    await startCollector({}, async ({ url, db }) => {
      const res = await post(
        url,
        "/v1/logs",
        otlp(
          logRecord("/app/a.js", "hunt.scenario=signup,hunt.step=1", [
            { name: "onlyInA", line: 8, column: 1, count: 2 },
            { name: "(anonymous)", line: 9, column: 3, count: 1 },
          ]),
          { timeUnixNano: "1", body: s("hello") },
        ),
      );
      expect(res.status).toBe(200);
      const logs = (await db.connection.runAndReadAll("SELECT count(*) AS n FROM otel_logs")).getRowObjectsJS();
      expect(Number((logs[0] as { n: unknown }).n)).toBe(1);
      const rows = (
        await db.connection.runAndReadAll(
          "SELECT service, scenario, step, file, function_name, line, col, count, exact FROM function_coverage ORDER BY line",
        )
      ).getRowObjectsJS();
      expect(rows).toEqual([
        { service: "api", scenario: "signup", step: "1", file: "/app/a.js", function_name: "onlyInA", line: 8, col: 1, count: 2n, exact: true },
        { service: "api", scenario: "signup", step: "1", file: "/app/a.js", function_name: "(anonymous)", line: 9, col: 3, count: 1n, exact: true },
      ]);
    });
  });

  test("GET /v1/coverage reads per trace id, scenario and step, summing deltas", async () => {
    await startCollector({}, async ({ url }) => {
      await post(url, "/v1/coverage", {
        coverage: [
          {
            service: "api",
            traceId: "t1",
            requestKey: "hunt.scenario=upgrade,hunt.step=2",
            file: "src/pay.rs",
            language: "rust",
            functions: [
              { name: "pay", line: 10, column: 1, endLine: 20, endColumn: 2, count: 1 },
              { name: "pay", line: 10, column: 1, endLine: 20, endColumn: 2, count: 2 },
            ],
          },
          {
            service: "api",
            traceId: "t2",
            requestKey: "hunt.scenario=upgrade,hunt.step=3",
            file: "src/other.rs",
            functions: [{ name: "other", line: 1, column: 1, count: 1 }],
          },
          { service: "web", requestKey: "hunt.scenario=upgrade,hunt.step=2", file: "web.ts", granularity: "script" },
        ],
      });
      const get = async (qs: string) =>
        ((await (await fetch(`${url}/v1/coverage?${qs}`)).json()) as { files: any[] }).files;
      const byTrace = await get("trace_id=t1");
      expect(byTrace).toHaveLength(1);
      expect(byTrace[0].functions).toEqual([
        { name: "pay", line: 10, column: 1, endLine: 20, endColumn: 2, count: 3 },
      ]);
      const step2 = await get("scenario=upgrade&step=2");
      expect(step2.map((f) => f.file).sort()).toEqual(["src/pay.rs", "web.ts"]);
      expect(step2.find((f) => f.file === "web.ts").granularity).toBe("script");
      expect(await get("scenario=nope")).toEqual([]);
      expect((await get("request_key=hunt.scenario%3Dupgrade%2Chunt.step%3D3"))[0].file).toBe("src/other.rs");
    });
  });

  test("a retried record with a messageId is idempotent; relay outbox is filled", async () => {
    await startCollector({}, async ({ url, db }) => {
      const body = {
        coverage: [{ messageId: "m1", file: "a.rs", requestKey: "hunt.scenario=x,hunt.step=1", functions: [{ name: "f", line: 1, column: 1, count: 1 }] }],
      };
      await post(url, "/v1/coverage", body);
      await post(url, "/v1/coverage", body);
      const n = (await db.connection.runAndReadAll("SELECT count(*) AS n FROM function_coverage")).getRowObjectsJS();
      expect(Number((n[0] as { n: unknown }).n)).toBe(1);
      const out = (await db.connection.runAndReadAll("SELECT path, relay_state FROM relay_outbox")).getRowObjectsJS();
      expect(out).toEqual([{ path: "/v1/coverage", relay_state: "pending" }]);
    });
  });

  test("rejects a record without a file", async () => {
    await startCollector({}, async ({ url }) => {
      expect((await post(url, "/v1/coverage", { coverage: [{ functions: [] }] })).status).toBe(400);
      expect((await post(url, "/v1/coverage", {})).status).toBe(400);
    });
  });

  test("another instance does not see the rows", async () => {
    await startCollector(
      { COLLECTOR_WRITE_KEYS: "a:ka,b:kb" },
      async ({ url }) => {
        const auth = (k: string) => ({ authorization: `Basic ${btoa(`${k}:`)}`, "content-type": "application/json" });
        await fetch(`${url}/v1/coverage`, {
          method: "POST",
          headers: auth("ka"),
          body: JSON.stringify({ coverage: [{ file: "a.rs", functions: [{ name: "f", count: 1 }] }] }),
        });
        const mine = await (await fetch(`${url}/v1/coverage`, { headers: auth("ka") })).json();
        const theirs = await (await fetch(`${url}/v1/coverage`, { headers: auth("kb") })).json();
        expect((mine as any).files).toHaveLength(1);
        expect((theirs as any).files).toHaveLength(0);
        expect((await fetch(`${url}/v1/coverage`)).status).toBe(401);
      },
    );
  });
});

describe("profiles", () => {
  test("stores one row per stack with frames, value and period", async () => {
    await startCollector({}, async ({ url, db }) => {
      const res = await post(url, "/v1/profiles", {
        profiles: [
          {
            service: "api",
            traceId: "t1",
            requestKey: "hunt.scenario=upgrade,hunt.step=2",
            sampleType: "cpu",
            unit: "nanoseconds",
            period: 10000000,
            samples: [
              { frames: ["memcpy", "handler", "main"], value: 3 },
              { frames: ["parse", "main"], value: 1 },
            ],
          },
        ],
      });
      expect(res.status).toBe(200);
      const rows = (
        await db.connection.runAndReadAll(
          "SELECT service, trace_id, scenario, step, sample_type, unit, period, frames::JSON AS frames, value FROM profile_samples ORDER BY value DESC",
        )
      ).getRowObjectsJS() as any[];
      expect(rows).toHaveLength(2);
      expect(rows[0]).toMatchObject({ service: "api", trace_id: "t1", scenario: "upgrade", step: "2", sample_type: "cpu", period: 10000000n, value: 3n });
      expect(JSON.parse(rows[0].frames)).toEqual(["memcpy", "handler", "main"]);
      const out = (await db.connection.runAndReadAll("SELECT path FROM relay_outbox")).getRowObjectsJS();
      expect(out).toHaveLength(2);
    });
  });

  test("rejects a body without profiles", async () => {
    await startCollector({}, async ({ url }) => {
      expect((await post(url, "/v1/profiles", {})).status).toBe(400);
    });
  });
});
