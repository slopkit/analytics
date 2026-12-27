import { describe, expect, test } from "bun:test";
import { startCollector } from "./helpers.ts";

function basic(key: string) {
  return `Basic ${Buffer.from(`${key}:`).toString("base64")}`;
}

function track(key?: string, extra: Record<string, string> = {}) {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (key) headers.authorization = basic(key);
  return {
    method: "POST",
    headers: { ...headers, ...extra },
    body: JSON.stringify({ type: "track", event: "X", userId: "u1" }),
  };
}

describe("write key compare", () => {
  test("keys that share a prefix resolve to their own instance", async () => {
    await startCollector(
      {
        COLLECTOR_WRITE_KEYS: "roast:sk_a,root:sk_ab",
        COLLECTOR_RATE_LIMIT_PER_KEY: "0",
      },
      async ({ url, db }) => {
        const a = await fetch(`${url}/v1/track`, track("sk_a"));
        expect(a.status).toBe(200);
        const b = await fetch(`${url}/v1/track`, track("sk_ab"));
        expect(b.status).toBe(200);
        const rows = await db.connection.runAndReadAll(
          `SELECT instance FROM events ORDER BY instance`,
        );
        expect(rows.getRowObjectsJS()).toEqual([
          { instance: "roast" },
          { instance: "root" },
        ]);
      },
    );
  });

  test("a malformed authorization header is 401, not 503", async () => {
    await startCollector(
      { COLLECTOR_WRITE_KEYS: "roast:sk_roast" },
      async ({ url }) => {
        const res = await fetch(`${url}/v1/track`, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            authorization: "Basic !!!not-base64!!!",
          },
          body: JSON.stringify({ type: "track", event: "X", userId: "u1" }),
        });
        expect(res.status).toBe(401);
      },
    );
  });

  test("an oversized authorization header is 401", async () => {
    await startCollector(
      { COLLECTOR_WRITE_KEYS: "roast:sk_roast" },
      async ({ url }) => {
        const res = await fetch(`${url}/v1/track`, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            authorization: `Basic ${"a".repeat(600)}`,
          },
          body: JSON.stringify({ type: "track", event: "X", userId: "u1" }),
        });
        expect(res.status).toBe(401);
      },
    );
  });
});

describe("ingest rate limit", () => {
  test("a same-key flood is 429 with retry-after and CORS", async () => {
    await startCollector(
      {
        COLLECTOR_WRITE_KEYS: "roast:sk_roast,root:sk_root",
        COLLECTOR_RATE_LIMIT_PER_KEY: "1",
        COLLECTOR_RATE_LIMIT_PER_SOURCE: "0",
      },
      async ({ url, db }) => {
        // rate 1 rps means a burst of 2.
        expect((await fetch(`${url}/v1/track`, track("sk_roast"))).status).toBe(200);
        expect((await fetch(`${url}/v1/track`, track("sk_roast"))).status).toBe(200);
        const limited = await fetch(`${url}/v1/track`, track("sk_roast"));
        expect(limited.status).toBe(429);
        expect(limited.headers.get("retry-after")).toBe("1");
        expect(limited.headers.get("access-control-allow-origin")).toBe("*");
        expect(limited.headers.get("access-control-expose-headers")).toBe(
          "retry-after",
        );
        expect(await limited.text()).toBe("too many requests");

        // Another key is not throttled, and the rejected request wrote nothing.
        expect((await fetch(`${url}/v1/track`, track("sk_root"))).status).toBe(200);
        const count = await db.connection.runAndReadAll(
          `SELECT instance, count(*) AS n FROM events GROUP BY instance ORDER BY instance`,
        );
        expect(count.getRowObjectsJS()).toMatchObject([
          { instance: "roast", n: 2n },
          { instance: "root", n: 1n },
        ]);
      },
    );
  });

  test("a per-source flood is 429 even without a valid key", async () => {
    await startCollector(
      {
        COLLECTOR_WRITE_KEYS: "roast:sk_roast",
        COLLECTOR_RATE_LIMIT_PER_KEY: "0",
        COLLECTOR_RATE_LIMIT_PER_SOURCE: "1",
      },
      async ({ url }) => {
        // rate 1 rps means a burst of 2, shared by every request from this socket.
        expect((await fetch(`${url}/v1/track`, track("sk_roast"))).status).toBe(200);
        expect((await fetch(`${url}/v1/track`, track())).status).toBe(401);
        const limited = await fetch(`${url}/v1/track`, track("sk_roast"));
        expect(limited.status).toBe(429);
        expect(limited.headers.get("retry-after")).toBe("1");
      },
    );
  });

  test("a bucket on one address does not unblock another bucket", async () => {
    await startCollector(
      {
        COLLECTOR_WRITE_KEYS: "roast:sk_roast,root:sk_root",
        COLLECTOR_RATE_LIMIT_PER_KEY: "1",
        COLLECTOR_RATE_LIMIT_PER_SOURCE: "1",
        COLLECTOR_TRUST_PROXY: "1",
      },
      async ({ url }) => {
        const from = (ip: string, key?: string) =>
          fetch(`${url}/v1/track`, track(key, { "x-forwarded-for": ip }));

        // Burn the key bucket and the address bucket of 10.0.0.1 (burst 2 each).
        expect((await from("10.0.0.1", "sk_roast")).status).toBe(200);
        expect((await from("10.0.0.1", "sk_roast")).status).toBe(200);
        expect((await from("10.0.0.1", "sk_roast")).status).toBe(429);

        // Another key is still blocked from that address by the source bucket.
        expect((await from("10.0.0.1", "sk_root")).status).toBe(429);

        // Rotating the address does not renew the exhausted key's bucket.
        expect((await from("10.0.0.3", "sk_roast")).status).toBe(429);

        // A different key from a different address has both buckets to itself.
        expect((await from("10.0.0.2", "sk_root")).status).toBe(200);
      },
    );
  });

  test("a disabled limiter never returns 429", async () => {
    await startCollector(
      {
        COLLECTOR_RATE_LIMIT_PER_KEY: "0",
        COLLECTOR_RATE_LIMIT_PER_SOURCE: "0",
      },
      async ({ url }) => {
        for (let i = 0; i < 20; i += 1) {
          const res = await fetch(`${url}/v1/track`, track());
          expect(res.status).toBe(200);
        }
      },
    );
  });

  test("x-forwarded-for picks the source bucket only when trusted", async () => {
    await startCollector(
      {
        COLLECTOR_RATE_LIMIT_PER_KEY: "0",
        COLLECTOR_RATE_LIMIT_PER_SOURCE: "1",
      },
      async ({ url }) => {
        // Untrusted: every address shares the socket bucket.
        const untrusted = [];
        for (let i = 0; i < 3; i += 1) {
          const res = await fetch(
            `${url}/v1/track`,
            track(undefined, { "x-forwarded-for": `10.0.0.${i}` }),
          );
          untrusted.push(res.status);
        }
        expect(untrusted).toEqual([200, 200, 429]);
      },
    );
    await startCollector(
      {
        COLLECTOR_RATE_LIMIT_PER_KEY: "0",
        COLLECTOR_RATE_LIMIT_PER_SOURCE: "1",
        COLLECTOR_TRUST_PROXY: "1",
      },
      async ({ url }) => {
        // Trusted: each forwarded address gets its own bucket.
        const distinct = [];
        for (let i = 0; i < 4; i += 1) {
          const res = await fetch(
            `${url}/v1/track`,
            track(undefined, { "x-forwarded-for": `10.1.0.${i}` }),
          );
          distinct.push(res.status);
        }
        expect(distinct).toEqual([200, 200, 200, 200]);

        // The last entry is the one the nearest proxy added; an earlier
        // entry cannot choose a bucket. 10.1.0.1 already spent one token above.
        const same = [];
        for (let i = 0; i < 3; i += 1) {
          const res = await fetch(
            `${url}/v1/track`,
            track(undefined, { "x-forwarded-for": "10.9.9.9, 10.1.0.1" }),
          );
          same.push(res.status);
        }
        expect(same).toEqual([200, 429, 429]);
      },
    );
  });

  test("the source bucket reads the configured client IP header", async () => {
    await startCollector(
      {
        COLLECTOR_RATE_LIMIT_PER_KEY: "0",
        COLLECTOR_RATE_LIMIT_PER_SOURCE: "1",
        COLLECTOR_TRUST_PROXY: "1",
        COLLECTOR_CLIENT_IP_HEADER: "cf-connecting-ip",
      },
      async ({ url }) => {
        const from = (ip: string) =>
          fetch(
            `${url}/v1/track`,
            track(undefined, {
              "cf-connecting-ip": ip,
              "x-forwarded-for": "10.7.7.7",
            }),
          );
        expect((await from("203.0.113.1")).status).toBe(200);
        expect((await from("203.0.113.2")).status).toBe(200);
        expect((await from("203.0.113.1")).status).toBe(200);
        expect((await from("203.0.113.1")).status).toBe(429);
      },
    );
  });
});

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
