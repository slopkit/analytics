import { afterEach, describe, expect, test } from "bun:test";
import { init, resetWebAnalyticsForTests } from "../src/index";
import { installDom } from "./dom";

afterEach(() => resetWebAnalyticsForTests());

function captureFetch() {
  const bodies: unknown[] = [];
  const fetchImpl: typeof fetch = async (_input, init) => {
    bodies.push(JSON.parse(String(init?.body)));
    return new Response(JSON.stringify({ success: true }), { status: 200 });
  };
  return { bodies, fetchImpl };
}

function eventBody(bodies: unknown[]) {
  return bodies.find((body) => "batch" in (body as object)) as {
    batch: Array<Record<string, unknown>>;
  };
}

function metricBody(bodies: unknown[]) {
  return bodies.find((body) => "metrics" in (body as object)) as {
    metrics: Array<Record<string, unknown>>;
  };
}

describe("web identity", () => {
  test("cookie identity is sent on page and metrics and omits anonymousIdScope", async () => {
    const dom = installDom();
    const { bodies, fetchImpl } = captureFetch();
    const a = init({
      writeKey: "wk",
      host: "http://collector.test",
      flushIntervalMs: 0,
      fetchImpl,
    });
    a.events.page({ properties: { path: "/pricing" } });
    a.metrics.record("web.vital.lcp", 1200, { unit: "ms" });
    await a.flush();
    a.close();
    const batch = eventBody(bodies).batch[0];
    expect(batch.anonymousId).toMatch(/^[0-9a-f-]{36}$/i);
    expect(batch.context).toMatchObject({
      page: { path: "/pricing" },
      userAgent: "TestUA",
      library: { name: "@slopkit/web-analytics" },
    });
    expect((batch.context as { anonymousIdScope?: string }).anonymousIdScope).toBeUndefined();
    expect(dom.cookies.raw).toContain("sk_anonymous_id=");
    const metrics = metricBody(bodies).metrics[0];
    expect(metrics.attributes).toMatchObject({
      anonymousId: batch.anonymousId,
      path: "/pricing",
    });
    expect((metrics.attributes as { anonymousIdScope?: string }).anonymousIdScope).toBeUndefined();
    expect(JSON.stringify(metrics.attributes)).not.toContain("userAgent");
    dom.uninstall();
  });

  test("blocked cookies set anonymousIdScope page on events and metrics", async () => {
    const dom = installDom({ cookieWritable: false });
    const { bodies, fetchImpl } = captureFetch();
    const a = init({
      writeKey: "wk",
      host: "http://collector.test",
      flushIntervalMs: 0,
      fetchImpl,
    });
    a.events.track({ event: "Click" });
    a.metrics.record("web.engagement.ms", 10);
    await a.flush();
    a.close();
    expect(eventBody(bodies).batch[0].context).toMatchObject({ anonymousIdScope: "page" });
    expect(metricBody(bodies).metrics[0].attributes).toMatchObject({
      anonymousIdScope: "page",
    });
    dom.uninstall();
  });

  test("identify writes sk_user_id and sends userId", async () => {
    const dom = installDom();
    const { bodies, fetchImpl } = captureFetch();
    const a = init({
      writeKey: "wk",
      host: "http://collector.test",
      flushIntervalMs: 0,
      fetchImpl,
    });
    a.events.identify({ userId: "u9", traits: { plan: "pro" } });
    await a.flush();
    a.close();
    expect(dom.cookies.raw).toContain("sk_user_id=u9");
    const ev = eventBody(bodies).batch[0];
    expect(ev.userId).toBe("u9");
    expect(ev.type).toBe("identify");
    dom.uninstall();
  });
});
