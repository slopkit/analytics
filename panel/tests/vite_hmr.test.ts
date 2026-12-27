import { describe, expect, test } from "bun:test";
import { startVite, vitePage, viteServerOptions } from "../src/vite.ts";

describe("vite HMR", () => {
  test("stays on by default, including NODE_ENV=production", () => {
    expect(viteServerOptions({}).hmr).not.toBe(false);
    expect(viteServerOptions({ NODE_ENV: "production" }).hmr).not.toBe(false);
  });

  test("is off when PANEL_VITE_HMR is disabled", () => {
    expect(viteServerOptions({ PANEL_VITE_HMR: "0" }).hmr).toBe(false);
    expect(viteServerOptions({ PANEL_VITE_HMR: "false" }).hmr).toBe(false);
  });

  test("omits the Vite client script when HMR is off", async () => {
    process.env.PANEL_VITE_HMR = "0";
    const vite = await startVite();
    try {
      const html = await (await vitePage(vite, "/events")).text();
      expect(html).not.toContain("/@vite/client");
      expect(html).toContain("/src/ui/main.tsx");
    } finally {
      await vite.close();
      delete process.env.PANEL_VITE_HMR;
    }
  }, 20_000);
});
