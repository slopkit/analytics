import { afterEach, describe, expect, jest, test } from "bun:test";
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

describe("sending the queue", () => {
  /** Runs `visit` on a fake clock. `sent` holds the names of each request's events. */
  async function onFakeClock(
    opts: { flushIntervalMs?: number },
    visit: (ctx: {
      track(event: string): void;
      sent: string[][];
      pass(ms: number): Promise<void>;
      hide: ReturnType<typeof installDom>["hide"];
      close(): void;
    }) => Promise<void>,
  ) {
    const dom = installDom();
    jest.useFakeTimers();
    try {
      const sent: string[][] = [];
      const a = init({
        ...opts,
        host: "http://collector.test",
        instruments: { page: false, engagement: false, navigation: false, vitals: false },
        fetchImpl: async (_input, request) => {
          const body = JSON.parse(String(request?.body)) as { batch: { event: string }[] };
          sent.push(body.batch.map((item) => item.event));
          return new Response(JSON.stringify({ success: true }), { status: 200 });
        },
      });
      await visit({
        track: (event) => a.events.track({ event }),
        sent,
        async pass(ms) {
          jest.advanceTimersByTime(ms);
          for (let i = 0; i < 20; i++) await Promise.resolve();
        },
        hide: dom.hide,
        close: a.close,
      });
    } finally {
      resetWebAnalyticsForTests();
      jest.useRealTimers();
      dom.uninstall();
    }
  }

  test("goes out after 1 second, then every 5 seconds", async () => {
    await onFakeClock({}, async ({ track, sent, pass }) => {
      track("A");
      await pass(999);
      expect(sent).toEqual([]);
      await pass(1);
      expect(sent).toEqual([["A"]]);
      track("B");
      await pass(4_999);
      track("C");
      expect(sent).toEqual([["A"]]);
      await pass(1);
      expect(sent).toEqual([["A"], ["B", "C"]]);
      track("D");
      await pass(4_999);
      expect(sent).toHaveLength(2);
      await pass(1);
      expect(sent).toEqual([["A"], ["B", "C"], ["D"]]);
    });
  });

  test("hiding or leaving the page sends everything at once", async () => {
    await onFakeClock({}, async ({ track, sent, pass, hide }) => {
      await pass(1_000);
      track("A");
      track("B");
      await pass(2_000);
      expect(sent).toEqual([]);
      await hide("visibilitychange");
      expect(sent).toEqual([["A", "B"]]);
      track("C");
      await hide("pagehide");
      expect(sent).toEqual([["A", "B"], ["C"]]);
    });
  });

  test("a flushIntervalMs from the caller replaces both", async () => {
    await onFakeClock({ flushIntervalMs: 2_000 }, async ({ track, sent, pass }) => {
      track("A");
      await pass(1_999);
      expect(sent).toEqual([]);
      await pass(1);
      expect(sent).toEqual([["A"]]);
    });
    await onFakeClock({ flushIntervalMs: 0 }, async ({ track, sent, pass }) => {
      track("A");
      await pass(20_000);
      expect(sent).toEqual([]);
    });
  });

  test("a request too large for keepalive goes without it", async () => {
    const dom = installDom();
    const keepalive: (boolean | undefined)[] = [];
    const a = init({
      host: "http://collector.test",
      flushIntervalMs: 0,
      instruments: { page: false },
      fetchImpl: async (_input, request) => {
        keepalive.push(request?.keepalive);
        return new Response(JSON.stringify({ success: true }), { status: 200 });
      },
    });
    try {
      a.events.track({ event: "Small" });
      await a.flush();
      // Three bytes a character: the limit counts bytes.
      for (let i = 0; i < 3; i++) a.events.track({ event: "Large", properties: { text: "\u20ac".repeat(8_000) } });
      await a.flush();
      expect(keepalive).toEqual([true, false]);
    } finally {
      a.close();
      dom.uninstall();
    }
  });

  test("close stops the timer", async () => {
    await onFakeClock({}, async ({ track, sent, pass, close }) => {
      await pass(1_000);
      close();
      await pass(0);
      track("A");
      await pass(20_000);
      expect(sent).toEqual([]);
    });
  });
});
