import { describe, expect, test } from "bun:test";
import { viteServerOptions } from "../src/vite";

describe("vite HMR", () => {
  test("stays on by default, including NODE_ENV=production", () => {
    expect(viteServerOptions({}).hmr).not.toBe(false);
    expect(viteServerOptions({ NODE_ENV: "production" }).hmr).not.toBe(false);
  });

  test("is off when PANEL_VITE_HMR is disabled", () => {
    expect(viteServerOptions({ PANEL_VITE_HMR: "0" }).hmr).toBe(false);
    expect(viteServerOptions({ PANEL_VITE_HMR: "false" }).hmr).toBe(false);
  });
});
