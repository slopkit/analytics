import { afterEach, describe, expect, test } from "bun:test";
import { startCollector } from "../../../collector/tests/helpers.ts";
import { init, resetWebAnalyticsForTests } from "../src/index.ts";
import { installDom } from "./dom.ts";

afterEach(() => resetWebAnalyticsForTests());

describe("web analytics against a collector", () => {
  test("init against startCollector writes a page row", async () => {
    await startCollector({}, async ({ url, db }) => {
      const dom = installDom();
      globalThis.history = {
        pushState() {},
        replaceState() {},
      } as unknown as History;

      const analytics = init({ host: url, flushIntervalMs: 0 });
      await analytics.flush();

      const rows = await db.connection.runAndReadAll(
        "SELECT type, anonymous_id FROM events WHERE type = 'page'",
      );
      expect(rows.getRowObjectsJS().length).toBeGreaterThan(0);

      analytics.close();
      dom.uninstall();
    });
  });

  test("the collector stores no address for cookieless events", async () => {
    await startCollector({}, async ({ url, db }) => {
      const dom = installDom();
      globalThis.history = { pushState() {}, replaceState() {} } as unknown as History;

      for (const cookies of [false, true]) {
        const analytics = init({ host: url, flushIntervalMs: 0, cookies });
        analytics.events.track({ event: cookies ? "With cookies" : "Cookieless" });
        await analytics.flush();
        analytics.close();
      }

      const rows = await db.connection.runAndReadAll(`
        SELECT event, variant_extract(context, 'ip')::VARCHAR AS ip
        FROM events WHERE type = 'track' ORDER BY event
      `);
      expect(rows.getRowObjectsJS()).toEqual([
        { event: "Cookieless", ip: null },
        { event: "With cookies", ip: "127.0.0.1" },
      ]);

      // Two page loads and their metrics are one visitor.
      for (let load = 0; load < 2; load++) {
        const analytics = init({ host: url, flushIntervalMs: 0 });
        analytics.metrics.record("web.loaded", load);
        await analytics.flush();
        analytics.close();
      }
      const visitors = await db.connection.runAndReadAll(`
        SELECT anonymous_id AS id FROM events WHERE variant_extract(context, 'cookieless')::BOOLEAN
        UNION
        SELECT variant_extract(attributes, 'anonymousId')::VARCHAR FROM metrics
        WHERE variant_extract(attributes, 'cookieless')::BOOLEAN
      `);
      expect(visitors.getRowObjectsJS()).toEqual([{ id: expect.stringMatching(/^[0-9a-f]{32}$/) }]);
      dom.uninstall();
    });
  });

  test("a page the client sends again on leaving is stored once", async () => {
    await startCollector({}, async ({ url, db }) => {
      const dom = installDom();
      globalThis.history = { pushState() {}, replaceState() {} } as unknown as History;
      let failed = false;
      const analytics = init({
        host: url,
        flushIntervalMs: 0,
        fetchImpl: (async (input: RequestInfo | URL, request?: RequestInit) => {
          const response = await fetch(input, request);
          if (failed) return response;
          // The collector stored it, but the page was unloading.
          failed = true;
          throw new TypeError("Failed to fetch");
        }) as typeof fetch,
      });
      await analytics.flush().catch(() => {});
      await analytics.flush();
      expect(failed).toBe(true);
      const rows = await db.connection.runAndReadAll(
        "SELECT count(*)::INTEGER AS n FROM events WHERE type = 'page'",
      );
      expect(rows.getRowObjectsJS()).toEqual([{ n: 1 }]);
      analytics.close();
      dom.uninstall();
    });
  });
});
