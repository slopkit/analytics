import { describe, expect, test } from "bun:test";
import { startCollector } from "../../../collector/tests/helpers.ts";
import { createAnalytics } from "../src/index.ts";

describe("analytics against a collector", () => {
  test("flush writes a track and a metric", async () => {
    await startCollector({}, async ({ url, db }) => {
      const analytics = createAnalytics({ host: url, flushIntervalMs: 0 });
      analytics.events.track({
        event: "Signed Up",
        userId: "u1",
        properties: { plan: "pro" },
      });
      analytics.metrics.record("checkout.latency", 184, {
        unit: "ms",
        attributes: { step: "pay" },
      });

      await analytics.flush();
      analytics.close();

      const events = await db.connection.runAndReadAll(
        `SELECT event, variant_extract(properties, 'plan')::VARCHAR AS plan FROM events`,
      );
      expect(events.getRowObjectsJS()[0]).toMatchObject({
        event: "Signed Up",
        plan: "pro",
      });

      const metrics = await db.connection.runAndReadAll(
        `SELECT name, value FROM metrics`,
      );
      expect(metrics.getRowObjectsJS()[0]).toMatchObject({
        name: "checkout.latency",
        value: 184,
      });
    });
  });
});
