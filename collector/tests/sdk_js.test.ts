import { describe, expect, test } from "bun:test";
import { startCollector } from "./helpers.ts";

describe("collector sdk.js", () => {
  test("GET /sdk.js is public javascript without CORS", async () => {
    await startCollector({}, async ({ url }) => {
      const res = await fetch(`${url}/sdk.js`);
      expect(res.status).toBe(200);
      expect(res.headers.get("content-type")).toContain("javascript");
      expect(res.headers.get("cache-control")).toBe("no-cache");
      expect(res.headers.get("access-control-allow-origin")).toBeNull();
      const text = await res.text();
      expect(text).toContain("slopkit");
      expect(text).toContain("init");
    });
  });
});
