import { afterEach, describe, expect, test } from "bun:test";
import { captureScriptOrigin, init, resetWebAnalyticsForTests } from "../src/index.ts";
import { installDom } from "./dom.ts";

afterEach(() => {
  resetWebAnalyticsForTests();
});

describe("init", () => {
  test("throws when host is missing and no script origin was captured", () => {
    expect(() => init("wk")).toThrow("host required");
    expect(() => init({ writeKey: "wk" })).toThrow("host required");
  });

  test("string init uses captured script origin", async () => {
    const posts: string[] = [];
    captureScriptOrigin("https://collector.example/sdk.js");
    const a = init({
      writeKey: "wk",
      flushIntervalMs: 0,
      fetchImpl: async (input) => {
        posts.push(String(input));
        return new Response(JSON.stringify({ success: true }), { status: 200 });
      },
    });
    a.events.track({ event: "X", userId: "u1" });
    await a.flush();
    expect(posts[0]).toBe("https://collector.example/v1/batch");
    a.close();
  });

  test("a relative sdk.js URL resolves against the page URL", () => {
    const dom = installDom({ href: "https://collector.example/docs/start" });
    try {
      expect(() => captureScriptOrigin("/sdk.js")).not.toThrow();
      const a = init({ flushIntervalMs: 0 });
      a.close();
    } finally {
      dom.uninstall();
    }
  });

  test("opts.host is required for npm-style init without a script origin", () => {
    const a = init({
      writeKey: "wk",
      host: "http://collector.test/",
      flushIntervalMs: 0,
      fetchImpl: async () =>
        new Response(JSON.stringify({ success: true }), { status: 200 }),
    });
    const again = init({
      writeKey: "other",
      host: "http://other.test",
      flushIntervalMs: 0,
    });
    expect(again).toBe(a);
    a.close();
  });

  test("allows a new instance after close", () => {
    const a = init({ host: "http://collector.test", flushIntervalMs: 0 });
    a.close();
    const b = init({ host: "http://collector.test", flushIntervalMs: 0 });
    expect(b).not.toBe(a);
    b.close();
  });
});
