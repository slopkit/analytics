import { describe, expect, test } from "bun:test";
import { createAnalytics, LOCAL_COLLECTOR } from "../src/index.ts";

describe("LOCAL_COLLECTOR", () => {
  test("is the laptop collector origin", () => {
    expect(LOCAL_COLLECTOR).toBe("http://127.0.0.1:7410");
  });
});

describe("createAnalytics queue", () => {
  test("flush on an empty queue does not fetch", async () => {
    const calls: string[] = [];
    const analytics = createAnalytics({
      host: "http://collector.test/",
      flushIntervalMs: 0,
      fetchImpl: async (input) => {
        calls.push(String(input));
        return new Response(JSON.stringify({ success: true }), { status: 200 });
      },
    });
    await analytics.flush();
    expect(calls).toEqual([]);
    analytics.close();
  });

  test("one flush posts events and metrics and uses btoa for the write key", async () => {
    const posts: { url: string; headers: Headers; body: unknown }[] = [];
    const analytics = createAnalytics({
      host: "http://collector.test/",
      writeKey: "wk",
      flushIntervalMs: 0,
      fetchImpl: async (input, init) => {
        posts.push({
          url: String(input),
          headers: new Headers(init?.headers),
          body: JSON.parse(String(init?.body)),
        });
        return new Response(JSON.stringify({ success: true }), { status: 200 });
      },
    });
    analytics.events.track({
      event: "Signed Up",
      userId: "u1",
      properties: { plan: "pro" },
    });
    analytics.events.identify({ userId: "u1", traits: { plan: "pro" } });
    analytics.metrics.record("checkout.latency", 184, {
      unit: "ms",
      attributes: { step: "pay" },
    });
    analytics.metrics.recordMany([{ name: "active.users", value: 3 }]);
    await analytics.flush();
    analytics.close();

    const batch = posts.find((p) => p.url === "http://collector.test/v1/batch");
    const metrics = posts.find((p) => p.url === "http://collector.test/v1/metrics");
    expect(batch).toBeTruthy();
    expect(metrics).toBeTruthy();
    const batchItems = (batch!.body as { batch: { type: string; messageId: string }[] }).batch;
    expect(batchItems).toHaveLength(2);
    expect(batchItems[0]).toMatchObject({
      type: "track",
      event: "Signed Up",
      userId: "u1",
    });
    expect(batchItems[1]).toMatchObject({ type: "identify", userId: "u1" });
    expect(batchItems[0].messageId.length).toBeGreaterThan(0);
    const metricItems = (metrics!.body as { metrics: { name: string; value: number }[] }).metrics;
    expect(metricItems).toHaveLength(2);
    expect(metricItems[0]).toMatchObject({
      name: "checkout.latency",
      value: 184,
      unit: "ms",
    });
    expect(metricItems[1]).toMatchObject({ name: "active.users", value: 3 });
    const expected = `Basic ${btoa("wk:")}`;
    expect(batch!.headers.get("authorization")).toBe(expected);
    expect(metrics!.headers.get("authorization")).toBe(expected);
    expect(batch!.headers.get("content-type")).toBe("application/json");
  });

  test("drops oversized events and non-finite metrics at enqueue", async () => {
    const posts: unknown[] = [];
    const analytics = createAnalytics({
      host: "http://collector.test",
      flushIntervalMs: 0,
      fetchImpl: async (_input, init) => {
        posts.push(JSON.parse(String(init?.body)));
        return new Response(JSON.stringify({ success: true }), { status: 200 });
      },
    });
    analytics.events.track({
      event: "Huge",
      userId: "u1",
      properties: { pad: "x".repeat(40_000) },
    });
    analytics.metrics.record("bad", Number.NaN);
    analytics.events.track({ event: "Ok", userId: "u1" });
    await analytics.flush();
    analytics.close();
    expect(posts).toHaveLength(1);
    expect((posts[0] as { batch: { event: string }[] }).batch).toEqual([
      expect.objectContaining({ event: "Ok" }),
    ]);
  });

  test("drops events without identity or track name without affecting valid siblings", async () => {
    const posts: unknown[] = [];
    const analytics = createAnalytics({
      host: "http://collector.test",
      flushIntervalMs: 0,
      fetchImpl: async (_input, init) => {
        posts.push(JSON.parse(String(init?.body)));
        return new Response("ok", { status: 200 });
      },
    });
    analytics.events.track({ event: "No identity" });
    analytics.events.identify({ anonymousId: "" });
    analytics.events.track({ userId: "u1" });
    analytics.events.track({ event: "Valid", userId: "u1" });
    await analytics.flush();
    analytics.close();

    expect(posts).toEqual([
      {
        batch: [expect.objectContaining({ event: "Valid", userId: "u1" })],
      },
    ]);
  });

  test("drops metric values that are not finite numbers", async () => {
    const posts: unknown[] = [];
    const analytics = createAnalytics({
      host: "http://collector.test",
      flushIntervalMs: 0,
      fetchImpl: async (_input, init) => {
        posts.push(JSON.parse(String(init?.body)));
        return new Response("ok", { status: 200 });
      },
    });
    analytics.metrics.record("string", "1" as unknown as number);
    analytics.metrics.record("null", null as unknown as number);
    analytics.metrics.record("false", false as unknown as number);
    analytics.metrics.record("valid", 1);
    await analytics.flush();
    analytics.close();

    expect(posts).toEqual([
      {
        metrics: [expect.objectContaining({ name: "valid", value: 1 })],
      },
    ]);
  });

  test("drops metrics that fit alone but not their envelope", async () => {
    const posts: unknown[] = [];
    const analytics = createAnalytics({
      host: "http://collector.test",
      flushIntervalMs: 0,
      fetchImpl: async (_input, init) => {
        posts.push(JSON.parse(String(init?.body)));
        return new Response(JSON.stringify({ success: true }), { status: 200 });
      },
    });
    const metric = {
      name: "near-limit",
      value: 1,
      attributes: { pad: "x".repeat(32_675) },
      messageId: "m",
      time: "t",
    };
    expect(new TextEncoder().encode(JSON.stringify(metric)).length).toBeLessThan(32_768);
    expect(new TextEncoder().encode(JSON.stringify({ metrics: [metric] })).length).toBeGreaterThan(
      32_768,
    );
    analytics.metrics.record(metric.name, metric.value, metric);
    await analytics.flush();
    analytics.close();
    expect(posts).toEqual([]);
  });
});

describe("createAnalytics flush errors", () => {
  test("503 requeues the same messageId; 400 does not", async () => {
    let metricStatus = 503;
    const metricBodies: { metrics: { messageId: string }[] }[] = [];
    const analytics = createAnalytics({
      host: "http://collector.test",
      flushIntervalMs: 0,
      fetchImpl: async (input, init) => {
        const url = String(input);
        const body = JSON.parse(String(init?.body));
        if (url.endsWith("/v1/metrics")) {
          metricBodies.push(body);
          return new Response("no", { status: metricStatus });
        }
        return new Response(JSON.stringify({ success: true }), { status: 200 });
      },
    });
    analytics.events.track({ event: "Ok", userId: "u1", messageId: "evt-1" });
    analytics.metrics.record("x", 1, { messageId: "met-1" });
    await expect(analytics.flush()).rejects.toBeTruthy();
    expect(metricBodies).toHaveLength(1);
    metricStatus = 200;
    await analytics.flush();
    expect(metricBodies).toHaveLength(2);
    expect(metricBodies[1]!.metrics[0]!.messageId).toBe("met-1");
    await analytics.flush();
    expect(metricBodies).toHaveLength(2);
    analytics.close();
  });

  test("429 waits for the next flush, with the same messageId", async () => {
    let status = 429;
    const bodies: { batch: { messageId: string }[] }[] = [];
    const analytics = createAnalytics({
      host: "http://collector.test",
      flushIntervalMs: 0,
      fetchImpl: async (_input, init) => {
        bodies.push(JSON.parse(String(init?.body)));
        return new Response("rate limit exceeded", { status, headers: { "retry-after": "1" } });
      },
    });
    analytics.events.track({ event: "late", anonymousId: "a" });
    await expect(analytics.flush()).rejects.toThrow("429");
    expect(bodies).toHaveLength(1);
    status = 200;
    await analytics.flush();
    await analytics.flush();
    analytics.close();
    expect(bodies).toHaveLength(2);
    expect(bodies[1]!.batch[0]!.messageId).toBe(bodies[0]!.batch[0]!.messageId);
  });

  test("401 and 413 do not requeue", async () => {
    const urls: string[] = [];
    const analytics = createAnalytics({
      host: "http://collector.test",
      flushIntervalMs: 0,
      fetchImpl: async (input) => {
        urls.push(String(input));
        const path = String(input);
        if (path.endsWith("/v1/batch")) return new Response("no", { status: 401 });
        return new Response("no", { status: 413 });
      },
    });
    analytics.events.track({ event: "E", userId: "u1" });
    analytics.metrics.record("n", 1);
    await expect(analytics.flush()).rejects.toBeTruthy();
    const after = urls.length;
    await expect(analytics.flush()).resolves.toBeUndefined();
    expect(urls.length).toBe(after);
    analytics.close();
  });

  test("overlapping flush calls do not POST the same snapshot twice", async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let batchCalls = 0;
    const analytics = createAnalytics({
      host: "http://collector.test",
      flushIntervalMs: 0,
      fetchImpl: async (input) => {
        if (String(input).endsWith("/v1/batch")) {
          batchCalls++;
          await gate;
        }
        return new Response(JSON.stringify({ success: true }), { status: 200 });
      },
    });
    analytics.events.track({ event: "E", userId: "u1", messageId: "once" });
    const first = analytics.flush();
    const second = analytics.flush();
    release();
    await Promise.all([first, second]);
    expect(batchCalls).toBe(1);
    analytics.close();
  });

  test("browser flush sets keepalive", async () => {
    const prev = globalThis.document;
    globalThis.document = {
      addEventListener() {},
      removeEventListener() {},
    } as unknown as Document;
    try {
      let keepalive: boolean | undefined;
      const analytics = createAnalytics({
        host: "http://collector.test",
        flushIntervalMs: 0,
        fetchImpl: async (_input, init) => {
          keepalive = Boolean(init?.keepalive);
          return new Response(JSON.stringify({ success: true }), { status: 200 });
        },
      });
      analytics.events.track({ event: "E", userId: "u1" });
      await analytics.flush();
      analytics.close();
      expect(keepalive).toBe(true);
    } finally {
      globalThis.document = prev;
    }
  });
});
