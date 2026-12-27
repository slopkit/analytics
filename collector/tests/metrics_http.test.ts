import { describe, expect, test } from "bun:test";
import { startCollector } from "./helpers.ts";

describe("thin metrics http", () => {
  test("persists opaque name and VARIANT attributes", async () => {
    await startCollector({}, async ({ url, db }) => {
      const res = await fetch(`${url}/v1/metrics`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          metrics: [
            {
              name: "checkout.latency",
              unit: "ms",
              attributes: { step: "pay" },
              value: 184,
              time: "2026-09-13T19:00:00.000Z",
              messageId: "met-1",
            },
          ],
        }),
      });
      expect(res.status).toBe(200);
      const q = await db.connection.runAndReadAll(`
        SELECT name, value, count, typeof(attributes) AS at, typeof(buckets) AS bt,
               variant_extract(attributes, 'step')::VARCHAR AS step
        FROM metrics
      `);
      const row = q.getRowObjectsJS()[0] as Record<string, unknown>;
      expect(row.name).toBe("checkout.latency");
      expect(row.value).toBe(184);
      expect(Number(row.count)).toBe(1);
      expect(row.step).toBe("pay");
      expect(String(row.at).toUpperCase()).toBe("VARIANT");
      expect(String(row.bt).toUpperCase()).toBe("VARIANT");
    });
  });

  test("rejects missing name or value", async () => {
    await startCollector({}, async ({ url }) => {
      const res = await fetch(`${url}/v1/metrics`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ metrics: [{ name: "x" }] }),
      });
      expect(res.status).toBe(400);
    });
  });
});
