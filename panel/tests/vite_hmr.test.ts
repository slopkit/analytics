import { describe, expect, test } from "bun:test";
import { viteServerOptions } from "../src/vite";

describe("vite HMR", () => {
  test("stays on outside production", () => {
    expect(viteServerOptions({}).hmr).not.toBe(false);
    expect(viteServerOptions({ NODE_ENV: "development" }).hmr).not.toBe(false);
  });

  test("is off in production", () => {
    expect(viteServerOptions({ NODE_ENV: "production" }).hmr).toBe(false);
  });
});
