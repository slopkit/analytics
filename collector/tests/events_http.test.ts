import { describe, expect, test } from "bun:test";
import { startCollector } from "./helpers.ts";

describe("segment http", () => {
  test("health is GET without a write key", async () => {
    await startCollector({}, async ({ url }) => {
      const res = await fetch(`${url}/health`);
      expect(res.status).toBe(200);
      expect(await res.text()).toBe("ok");
    });
  });

  test("track persists VARIANT properties and dedups messageId", async () => {
    await startCollector({}, async ({ url, db }) => {
      const body = {
        type: "track",
        event: "Signed Up",
        userId: "u1",
        messageId: "m-1",
        properties: { plan: "pro" },
      };
      const a = await fetch(`${url}/v1/track`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      const b = await fetch(`${url}/v1/track`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      expect(a.status).toBe(200);
      expect(b.status).toBe(200);
      const q = await db.connection.runAndReadAll(`
        SELECT message_id, event, variant_extract(properties, 'plan')::VARCHAR AS plan,
               typeof(properties) AS ptype
        FROM events
      `);
      const rows = q.getRowObjectsJS();
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ message_id: "m-1", event: "Signed Up", plan: "pro" });
      expect(String((rows[0] as { ptype: string }).ptype).toUpperCase()).toBe("VARIANT");
    });
  });
});
