import { describe, expect, test } from "bun:test";
import { clientInfo, normalizeIp, stampContext } from "../src/client_info.ts";
import { relayOnce } from "../src/relay.ts";
import { startCollector } from "./helpers.ts";

describe("client info", () => {
  test("normalizes addresses", () => {
    expect(normalizeIp("::ffff:203.0.113.9")).toBe("203.0.113.9");
    expect(normalizeIp("203.0.113.9:5123")).toBe("203.0.113.9");
    expect(normalizeIp("[2001:DB8::1]:443")).toBe("2001:db8::1");
    expect(normalizeIp("not an ip")).toBeUndefined();
    expect(normalizeIp("")).toBeUndefined();
  });

  const trusted = { trustProxy: true, ipHeader: "x-forwarded-for", countryHeader: "cf-ipcountry" };

  test("ignores forwarding and country headers unless the proxy is trusted", () => {
    const headers = new Headers({ "x-forwarded-for": "198.51.100.7", "cf-ipcountry": "PL" });
    expect(clientInfo(headers, "127.0.0.1", { ...trusted, trustProxy: false })).toEqual({ ip: "127.0.0.1" });
    expect(clientInfo(headers, "127.0.0.1", trusted)).toEqual({ ip: "198.51.100.7", country: "PL" });
  });

  test("uses the last forwarded entry, which the nearest proxy added", () => {
    const headers = new Headers({ "x-forwarded-for": "6.6.6.6, 198.51.100.7" });
    expect(clientInfo(headers, "10.0.0.2", trusted)).toEqual({ ip: "198.51.100.7" });
  });

  test("reads only the configured headers", () => {
    const headers = new Headers({
      "cf-connecting-ip": "198.51.100.7",
      "x-forwarded-for": "6.6.6.6",
      "cf-ipcountry": "DE",
      "x-country-code": "RU",
    });
    const cf = { trustProxy: true, ipHeader: "cf-connecting-ip", countryHeader: "cf-ipcountry" };
    expect(clientInfo(headers, "10.0.0.2", cf)).toEqual({ ip: "198.51.100.7", country: "DE" });
    // No country header configured: no country, whatever the client sends.
    expect(clientInfo(headers, "10.0.0.2", { ...cf, countryHeader: "" })).toEqual({ ip: "198.51.100.7" });
    // Missing or invalid address header falls back to the socket peer.
    expect(clientInfo(new Headers({ "cf-connecting-ip": "nope" }), "10.0.0.2", cf)).toEqual({ ip: "10.0.0.2" });
  });

  test("drops unknown countries", () => {
    const headers = new Headers({ "x-forwarded-for": "198.51.100.7", "cf-ipcountry": "XX" });
    expect(clientInfo(headers, "10.0.0.2", trusted)).toEqual({ ip: "198.51.100.7" });
  });

  test("stamping replaces what the client claimed", () => {
    expect(stampContext({ ip: "1.1.1.1", country: "US", page: { path: "/" } }, { ip: "9.9.9.9" })).toEqual({
      page: { path: "/" },
      ip: "9.9.9.9",
    });
    expect(stampContext(undefined, {})).toEqual({});
  });

  test("track stores ip and country in context", async () => {
    await startCollector({ COLLECTOR_TRUST_PROXY: "1", COLLECTOR_COUNTRY_HEADER: "CF-IPCountry" }, async ({ url, db }) => {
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

  test("a cookieless event keeps the country and gets no address", () => {
    const seen = { ip: "9.9.9.9", country: "DE" };
    expect(stampContext({ cookieless: true, ip: "1.1.1.1" }, seen)).toEqual({ cookieless: true, country: "DE" });
    // Only the marker itself counts, not the page-scoped id or a lookalike value.
    expect(stampContext({ anonymousIdScope: "page" }, seen)).toEqual({ anonymousIdScope: "page", ...seen });
    expect(stampContext({ cookieless: "true" }, seen)).toEqual({ cookieless: "true", ...seen });
  });

  test("the address of a cookieless visitor reaches no table, relay or upstream collector", async () => {
    const env = { COLLECTOR_TRUST_PROXY: "1", COLLECTOR_COUNTRY_HEADER: "CF-IPCountry" };
    const visitor = "203.0.113.9";
    const post = (url: string, path: string, body: unknown) =>
      fetch(`${url}${path}`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-forwarded-for": visitor, "cf-ipcountry": "de" },
        body: JSON.stringify(body),
      });
    const event = (name: string, context: Record<string, unknown>) => ({
      type: "track",
      event: name,
      anonymousId: "a1",
      context,
    });
    const contexts = `
      SELECT event,
             variant_extract(context, 'ip')::VARCHAR AS ip,
             variant_extract(context, 'country')::VARCHAR AS country
      FROM events ORDER BY event
    `;
    await startCollector(env, async (local) => {
      const marked = { cookieless: true, ip: visitor };
      expect((await post(local.url, "/v1/batch", { batch: [event("Batched", marked)] })).status).toBe(200);
      expect((await post(local.url, "/v1/track", event("Tracked", marked))).status).toBe(200);
      expect(
        (await post(local.url, "/v1/metrics", { metrics: [{ name: "web.vital.lcp", value: 1 }] })).status,
      ).toBe(200);
      expect((await local.db.connection.runAndReadAll(contexts)).getRowObjectsJS()).toEqual([
        { event: "Batched", ip: null, country: "DE" },
        { event: "Tracked", ip: null, country: "DE" },
      ]);
      for (const table of ["events", "metrics", "relay_outbox"]) {
        const rows = await local.db.connection.runAndReadAll(`SELECT to_json(t)::VARCHAR AS row FROM ${table} t`);
        const stored = JSON.stringify(rows.getRowObjectsJS());
        expect(stored).toContain("message_id");
        expect(stored).not.toContain(visitor);
      }

      // An unmarked event in the same collector still gets its address.
      await post(local.url, "/v1/track", event("Unmarked", {}));
      await startCollector({}, async (upstream) => {
        await relayOnce({
          connection: local.db.connection,
          upstreamUrl: upstream.url,
          writeKey: "",
          optOut: false,
        });
        const relayed = await upstream.db.connection.runAndReadAll(contexts);
        // Upstream stamps what it sees: the relaying collector's socket address.
        expect(relayed.getRowObjectsJS()).toEqual([
          { event: "Batched", ip: null, country: null },
          { event: "Tracked", ip: null, country: null },
          { event: "Unmarked", ip: "127.0.0.1", country: null },
        ]);
      });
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
