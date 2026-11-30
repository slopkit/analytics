import { describe, expect, test } from "bun:test";
import { clientInfo, normalizeIp, stampContext } from "../src/client_info";
import { startCollector } from "./helpers";

describe("client info", () => {
  test("normalizes addresses", () => {
    expect(normalizeIp("::ffff:203.0.113.9")).toBe("203.0.113.9");
    expect(normalizeIp("203.0.113.9:5123")).toBe("203.0.113.9");
    expect(normalizeIp("[2001:DB8::1]:443")).toBe("2001:db8::1");
    expect(normalizeIp("not an ip")).toBeUndefined();
    expect(normalizeIp("")).toBeUndefined();
  });

  test("ignores forwarding and country headers unless the proxy is trusted", () => {
    const headers = new Headers({ "x-forwarded-for": "198.51.100.7", "cf-ipcountry": "PL" });
    expect(clientInfo(headers, "127.0.0.1", false)).toEqual({ ip: "127.0.0.1" });
    expect(clientInfo(headers, "127.0.0.1", true)).toEqual({ ip: "198.51.100.7", country: "PL" });
  });

  test("takes the first forwarded hop and drops unknown countries", () => {
    const headers = new Headers({ "x-forwarded-for": "198.51.100.7, 10.0.0.2", "cf-ipcountry": "XX" });
    expect(clientInfo(headers, "10.0.0.2", true)).toEqual({ ip: "198.51.100.7" });
  });

  test("stamping replaces what the client claimed", () => {
    expect(stampContext({ ip: "1.1.1.1", country: "US", page: { path: "/" } }, { ip: "9.9.9.9" })).toEqual({
      page: { path: "/" },
      ip: "9.9.9.9",
    });
    expect(stampContext(undefined, {})).toEqual({});
  });

  test("track stores ip and country in context", async () => {
    await startCollector({ COLLECTOR_TRUST_PROXY: "1" }, async ({ url, db }) => {
      const res = await fetch(`${url}/v1/track`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-forwarded-for": "203.0.113.9",
          "cf-ipcountry": "de",
        },
        body: JSON.stringify({
          event: "Clicked",
          anonymousId: "a1",
          context: { ip: "6.6.6.6", country: "RU", page: { path: "/x" } },
        }),
      });
      expect(res.status).toBe(200);
      const q = await db.connection.runAndReadAll(`
        SELECT variant_extract(context, 'ip')::VARCHAR AS ip,
               variant_extract(context, 'country')::VARCHAR AS country,
               variant_extract(variant_extract(context, 'page'), 'path')::VARCHAR AS path
        FROM events
      `);
      expect(q.getRowObjectsJS()).toEqual([{ ip: "203.0.113.9", country: "DE", path: "/x" }]);
    });
  });

  test("without a trusted proxy the socket address is stored", async () => {
    await startCollector({}, async ({ url, db }) => {
      await fetch(`${url}/v1/track`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-forwarded-for": "203.0.113.9", "cf-ipcountry": "DE" },
        body: JSON.stringify({ event: "Clicked", anonymousId: "a1" }),
      });
      const q = await db.connection.runAndReadAll(`
        SELECT variant_extract(context, 'ip')::VARCHAR AS ip,
               variant_extract(context, 'country')::VARCHAR AS country
        FROM events
      `);
      expect(q.getRowObjectsJS()).toEqual([{ ip: "127.0.0.1", country: null }]);
    });
  });
});
