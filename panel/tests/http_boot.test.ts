import { describe, expect, test } from "bun:test";
import type { PanelState } from "../src/http.ts";
import { startPanelHttp } from "../src/http.ts";

describe("panel HTTP boot", () => {
  test("serves /health before the UI is ready", async () => {
    let resolveBoot!: (value: { state: PanelState; ui: { dist: string } }) => void;
    const boot = new Promise<{ state: PanelState; ui: { dist: string } }>((resolve) => {
      resolveBoot = resolve;
    });
    const http = startPanelHttp(
      { httpHost: "127.0.0.1", httpPort: 0, internalToken: "test-secret" },
      boot,
    );
    try {
      const health = await fetch(`${http.url}/health`);
      expect(health.status).toBe(200);
      expect(await health.text()).toBe("ok");
      const page = await fetch(`${http.url}/events`);
      expect(page.status).toBe(503);
      expect(await page.text()).toBe("starting");
    } finally {
      resolveBoot({ state: {} as PanelState, ui: { dist: "/tmp/missing-panel-dist" } });
      http.stop();
    }
  });
});
