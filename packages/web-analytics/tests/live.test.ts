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
});
