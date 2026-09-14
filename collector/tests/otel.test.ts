import { describe, expect, test } from "bun:test";
import { parseOtlpLogs, parseOtlpMetrics, parseOtlpTraces } from "../src/otel";
import { DEFAULT_HISTOGRAM_BOUNDS } from "../src/metrics_fill";

const now = new Date("2026-09-13T20:00:00.000Z");

test("span message_id is trace_id + unit separator + span_id", () => {
  const r = parseOtlpTraces(
    {
      resourceSpans: [
        {
          scopeSpans: [
            {
              spans: [
                {
                  traceId: "aa",
                  spanId: "bb",
                  startTimeUnixNano: "1000000000",
                },
              ],
            },
          ],
        },
      ],
    },
    now,
  );
  expect(r.ok).toBe(true);
  if (r.ok) expect(r.rows[0]?.message_id).toBe("aa\u001fbb");
});

test("otlp metric point becomes a thin row with attributes", () => {
  const r = parseOtlpMetrics(
    {
      resourceMetrics: [
        {
          scopeMetrics: [
            {
              metrics: [
                {
                  name: "http.server.duration",
                  unit: "ms",
                  gauge: {
                    dataPoints: [
                      {
                        asDouble: 12,
                        timeUnixNano: "1000000000",
                        attributes: [{ key: "route", value: { stringValue: "/x" } }],
                      },
                    ],
                  },
                },
              ],
            },
          ],
        },
      ],
    },
    now,
    DEFAULT_HISTOGRAM_BOUNDS,
  );
  expect(r.ok).toBe(true);
  if (r.ok) {
    expect(r.rows[0]?.name).toBe("http.server.duration");
    expect(r.rows[0]?.value).toBe(12);
    expect(r.rows[0]?.attributes).toEqual({ route: "/x" });
  }
});

test("otlp log gets a message_id", () => {
  const r = parseOtlpLogs(
    { resourceLogs: [{ scopeLogs: [{ logRecords: [{ timeUnixNano: "1" }] }] }] },
    now,
  );
  expect(r.ok).toBe(true);
  if (r.ok) expect(r.rows[0]?.message_id.length).toBeGreaterThan(0);
});
