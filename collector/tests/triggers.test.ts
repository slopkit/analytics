import { describe, expect, test } from "bun:test";
import { applyOptOut } from "../src/db.ts";
import { startCollector } from "./helpers.ts";

describe("relay_outbox", () => {
  test("event insert creates a pending /v1/batch row", async () => {
    await startCollector({}, async ({ url, db }) => {
      await fetch(`${url}/v1/track`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          type: "track",
          event: "Signed Up",
          userId: "u1",
          messageId: "m-out",
        }),
      });
      const q = await db.connection.runAndReadAll(`
        SELECT message_id, path, relay_state, typeof(body) AS bt
        FROM relay_outbox
      `);
      const rows = q.getRowObjectsJS();
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({
        message_id: "m-out",
        path: "/v1/batch",
        relay_state: "pending",
      });
      expect(String((rows[0] as { bt: string }).bt).toUpperCase()).toBe("VARIANT");
    });
  });

  test("opt-out marks new outbox rows skipped", async () => {
    await startCollector({ COLLECTOR_OPT_OUT: "1" }, async ({ url, db }) => {
      await applyOptOut(db.connection, true);
      await fetch(`${url}/v1/metrics`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          metrics: [{ name: "n", value: 1, messageId: "m-skip" }],
        }),
      });
      const q = await db.connection.runAndReadAll(
        `SELECT path, relay_state FROM relay_outbox WHERE message_id = 'm-skip'`,
      );
      expect(q.getRowObjectsJS()[0]).toMatchObject({
        path: "/v1/metrics",
        relay_state: "skipped",
      });
    });
  });
});
