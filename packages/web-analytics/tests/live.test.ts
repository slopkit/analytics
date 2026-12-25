import { afterEach, describe, expect, test } from "bun:test";
import { startCollector } from "../../../collector/tests/helpers";
import { init, resetWebAnalyticsForTests } from "../src/index";
import { installDom } from "./dom";

afterEach(() => resetWebAnalyticsForTests());

describe("web analytics against a collector", () => {
  test("init against startCollector writes a page row", async () => {
    await startCollector({}, async ({ url, db }) => {
      const dom = installDom();
      globalThis.history = {
        pushState() {},
        replaceState() {},
      } as History;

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
      globalThis.history = { pushState() {}, replaceState() {} } as History;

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
      dom.uninstall();
    });
  });
});
