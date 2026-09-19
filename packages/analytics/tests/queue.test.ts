import { describe, expect, test } from "bun:test";
import { createAnalytics, LOCAL_COLLECTOR } from "../src/index";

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
