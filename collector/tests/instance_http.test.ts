import { describe, expect, test } from "bun:test";
import { startCollector } from "./helpers";

function basic(key: string) {
  return `Basic ${Buffer.from(`${key}:`).toString("base64")}`;
}

describe("instance stamp", () => {
  test("write key roast stamps instance roast and ignores body.instance", async () => {
    await startCollector(
      { COLLECTOR_WRITE_KEYS: "roast:sk_roast,root:sk_root" },
      async ({ url, db }) => {
        const res = await fetch(`${url}/v1/track`, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            authorization: basic("sk_roast"),
          },
          body: JSON.stringify({
            type: "track",
            event: "Signed Up",
            userId: "u1",
            instance: "root",
          }),
        });
        expect(res.status).toBe(200);
        const q = await db.connection.runAndReadAll(
          `SELECT instance, event FROM events`,
        );
        expect(q.getRowObjectsJS()[0]).toMatchObject({
          instance: "roast",
          event: "Signed Up",
        });
      },
    );
  });

  test("unknown key is 401 when the map is set", async () => {
    await startCollector(
      { COLLECTOR_WRITE_KEYS: "roast:sk_roast" },
      async ({ url }) => {
        const res = await fetch(`${url}/v1/track`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            type: "track",
            event: "X",
            userId: "u1",
          }),
        });
        expect(res.status).toBe(401);
      },
    );
  });

  test("empty map stamps COLLECTOR_INSTANCE without a key", async () => {
    await startCollector({ COLLECTOR_INSTANCE: "laptop" }, async ({ url, db }) => {
      const res = await fetch(`${url}/v1/track`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          type: "track",
          event: "X",
          userId: "u1",
        }),
      });
      expect(res.status).toBe(200);
      const q = await db.connection.runAndReadAll(`SELECT instance FROM events`);
      expect(q.getRowObjectsJS()[0]).toMatchObject({ instance: "laptop" });
    });
  });
});
