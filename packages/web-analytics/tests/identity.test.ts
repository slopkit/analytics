import { afterEach, describe, expect, test } from "bun:test";
import pkg from "../package.json" with { type: "json" };
import type { FetchLike } from "@slopkit/analytics";
import { init, resetWebAnalyticsForTests } from "../src/index.ts";
import { createIdentity } from "../src/identity.ts";
import { installDom } from "./dom.ts";

afterEach(() => resetWebAnalyticsForTests());

function captureFetch() {
  const bodies: unknown[] = [];
  const fetchImpl: FetchLike = async (_input, init) => {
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
    const dom = installDom({
      href: "https://app.example/pricing?q=team&utm_source=news&utm_medium=email&utm_campaign=launch&utm_term=analytics&utm_content=hero",
    });
    const { bodies, fetchImpl } = captureFetch();
    const a = init({
      writeKey: "wk",
      host: "http://collector.test",
      cookies: true,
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
      page: {
        path: "/pricing",
        url: "https://app.example/pricing?q=team&utm_source=news&utm_medium=email&utm_campaign=launch&utm_term=analytics&utm_content=hero",
        title: "Pricing",
        referrer: "https://google.com/",
        search: "?q=team&utm_source=news&utm_medium=email&utm_campaign=launch&utm_term=analytics&utm_content=hero",
      },
      userAgent: "TestUA",
      locale: "en-US",
      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      screen: { width: 1440, height: 900, density: 2 },
      campaign: {
        utm_source: "news",
        utm_medium: "email",
        utm_campaign: "launch",
        utm_term: "analytics",
        utm_content: "hero",
      },
      library: { name: "@slopkit/web-analytics", version: pkg.version },
    });
    expect((batch.context as { anonymousIdScope?: string }).anonymousIdScope).toBeUndefined();
    expect(dom.cookies.raw).toContain("sk_anonymous_id=");
    const metrics = metricBody(bodies).metrics[0];
    expect(metrics.attributes).toMatchObject({
      anonymousId: batch.anonymousId,
      host: "app.example",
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
      cookies: true,
      flushIntervalMs: 0,
      fetchImpl,
    });
    a.events.track({ event: "Click" });
    a.metrics.record("web.engagement.ms", 10);
    await a.flush();
    a.close();
    expect(eventBody(bodies).batch[0].context).toMatchObject({ anonymousIdScope: "page" });
    // Blocked cookies are not cookieless mode: the collector still stamps the address.
    expect(eventBody(bodies).batch[0].context).not.toHaveProperty("cookieless");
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
      cookies: true,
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

  test("writes required cookie attributes and refreshes the session cookie", () => {
    const dom = installDom();
    const start = 1_700_000_000_000;
    const originalNow = Date.now;
    Date.now = () => start;
    try {
      const a = init({ host: "http://collector.test", cookies: true, flushIntervalMs: 0 });
      a.close();
    } finally {
      Date.now = originalNow;
    }
    expect(dom.cookies.writes.some((write) =>
      write.startsWith("sk_anonymous_id=") &&
      write.includes("Path=/; SameSite=Lax; Max-Age=31536000; Secure"),
    )).toBe(true);
    expect(dom.cookies.writes.some((write) =>
      write.startsWith("sk_session_started=") &&
      write.includes("Path=/; SameSite=Lax; Max-Age=1800; Secure"),
    )).toBe(true);
    dom.uninstall();
  });

  test("starts a new session after expiry", () => {
    const dom = installDom();
    const originalNow = Date.now;
    let now = 1_700_000_000_000;
    Date.now = () => now;
    try {
      const first = init({ host: "http://collector.test", cookies: true, flushIntervalMs: 0 });
      first.close();
      const firstSession = Number(
        dom.cookies.raw.match(/sk_session_started=([^;]+)/)?.[1],
      );
      now += 1_801_000;
      const second = init({ host: "http://collector.test", cookies: true, flushIntervalMs: 0 });
      second.close();
      const secondSession = Number(
        dom.cookies.raw.match(/sk_session_started=([^;]+)/)?.[1],
      );
      expect(secondSession).toBe(now);
      expect(secondSession).not.toBe(firstSession);
    } finally {
      Date.now = originalNow;
    }
    dom.uninstall();
  });

  test("touchSession slides the existing session start", () => {
    const dom = installDom();
    const originalNow = Date.now;
    let now = 1_700_000_000_000;
    Date.now = () => now;
    try {
      const identity = createIdentity({ cookies: true });
      dom.cookies.writes.length = 0;
      identity.touchSession();
      now += 1_801_000;
      identity.touchSession();
      expect(identity.sessionStarted).toBe(now);
    } finally {
      Date.now = originalNow;
    }
    expect(dom.cookies.writes).toHaveLength(2);
    expect(dom.cookies.writes[0]).toMatch(
      /^sk_session_started=1700000000000; Path=\/; SameSite=Lax; Max-Age=1800; Secure$/,
    );
    expect(dom.cookies.writes[1]).toMatch(
      /^sk_session_started=1700001801000; Path=\/; SameSite=Lax; Max-Age=1800; Secure$/,
    );
    dom.uninstall();
  });

  for (const [how, blocked] of [
    ["ignores the write", { cookieWritable: false }],
    ["throws", { cookieThrows: true }],
  ] as const) {
    test(`blocked cookies keep the session for the page load when the browser ${how}`, () => {
      const dom = installDom(blocked);
      const originalNow = Date.now;
      const start = 1_700_000_000_000;
      let now = start;
      Date.now = () => now;
      try {
        const identity = createIdentity({ cookies: true });
        now = start + 60_000;
        identity.touchSession();
        expect(identity.sessionStarted).toBe(start);
        now = start + 1_801_000;
        identity.touchSession();
        expect(identity.sessionStarted).toBe(now);
        const rolledOver = now;
        now += 60_000;
        identity.touchSession();
        expect(identity.sessionStarted).toBe(rolledOver);
        expect(identity.eventContext()).toMatchObject({ anonymousIdScope: "page" });
        expect(identity.eventContext()).not.toHaveProperty("cookieless");
        expect(identity.metricAttributes()).toMatchObject({ anonymousIdScope: "page" });
        expect(identity.metricAttributes()).not.toHaveProperty("cookieless");
      } finally {
        Date.now = originalNow;
        dom.uninstall();
      }
    });
  }

  test("a late metric signal rolls over and refreshes the session cookie", () => {
    const dom = installDom();
    const originalNow = Date.now;
    let now = 1_700_000_000_000;
    Date.now = () => now;
    try {
      const a = init({ host: "http://collector.test", cookies: true, flushIntervalMs: 0 });
      dom.cookies.writes.length = 0;
      now += 1_801_000;
      a.metrics.record("web.vital.lcp", 1200);
      expect(dom.cookies.writes).toContain(
        "sk_session_started=1700001801000; Path=/; SameSite=Lax; Max-Age=1800; Secure",
      );
      a.close();
    } finally {
      Date.now = originalNow;
    }
    dom.uninstall();
  });

  test("recordMany merges caller attributes while enforcing identity ids", async () => {
    const dom = installDom();
    const { bodies, fetchImpl } = captureFetch();
    const a = init({
      writeKey: "wk",
      host: "http://collector.test",
      cookies: true,
      flushIntervalMs: 0,
      fetchImpl,
    });
    a.events.identify({ userId: "identity-user" });
    a.metrics.recordMany([
      {
        name: "web.batch",
        value: 3,
        attributes: {
          anonymousId: "caller-anonymous",
          userId: "caller-user",
          custom: "caller-wins",
        },
      },
    ]);
    await a.flush();
    a.close();
    const attributes = metricBody(bodies).metrics[0].attributes as Record<string, unknown>;
    expect(attributes.anonymousId).not.toBe("caller-anonymous");
    expect(attributes.userId).toBe("identity-user");
    expect(attributes.custom).toBe("caller-wins");
    dom.uninstall();
  });

  test("falls back to page-scoped identity when the cookie setter throws", async () => {
    const dom = installDom({ cookieThrows: true });
    const { bodies, fetchImpl } = captureFetch();
    expect(() =>
      init({
        writeKey: "wk",
        host: "http://collector.test",
        cookies: true,
        flushIntervalMs: 0,
        fetchImpl,
      }),
    ).not.toThrow();
    const a = init({ host: "http://collector.test", cookies: true, flushIntervalMs: 0, fetchImpl });
    a.events.track({ event: "Throws" });
    await a.flush();
    a.close();
    expect(eventBody(bodies).batch[0].context).toMatchObject({
      anonymousIdScope: "page",
    });
    dom.uninstall();
  });
});
