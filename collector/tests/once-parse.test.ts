import { describe, expect, test } from "bun:test";
import { metricsIngestUrl, parseOnceInput } from "../src/once-input.ts";

describe("once input", () => {
  test("reads a bare event for compatibility", () => {
    const event = {
      eventId: "e1",
      anonymousId: "a1",
      name: "runtime.connected",
      catalogVersion: "1.0.0",
      timestamp: "2026-09-16T00:00:00.000Z",
      properties: { runtimeCategory: "local" },
    };
    expect(parseOnceInput(JSON.stringify(event))).toEqual({ event, metrics: [] });
  });

  test("reads an event and metrics envelope", () => {
    const event = {
      eventId: "e1",
      anonymousId: "a1",
      name: "agent.pull.completed",
      catalogVersion: "1.0.0",
      timestamp: "2026-09-16T00:00:00.000Z",
      properties: { name: "deepwriter" },
    };
    const metrics = [{ name: "rig.pull.count", value: 1 }];
    expect(parseOnceInput(JSON.stringify({ event, metrics }))).toEqual({
      event,
      metrics,
    });
  });

  test("derives /v1/metrics from the batch ingest URL", () => {
    expect(metricsIngestUrl("https://analytics.slopkit.dev/v1/batch")).toBe(
      "https://analytics.slopkit.dev/v1/metrics",
    );
    expect(metricsIngestUrl("https://analytics.example.test")).toBe(
      "https://analytics.example.test/v1/metrics",
    );
  });
});
