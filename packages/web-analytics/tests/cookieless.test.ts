import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { createIdentity } from "../src/identity.ts";
import { init, resetWebAnalyticsForTests } from "../src/index.ts";
import { installDom } from "./dom.ts";

const STORAGE = ["localStorage", "sessionStorage", "indexedDB", "caches", "cookieStore"];
const EARLIER_COOKIES = "sk_anonymous_id=earlier; sk_user_id=earlier-user; sk_session_started=1";

let touched: string[] = [];
let restore: Array<() => void> = [];

/** Record every access to a storage global, on `globalThis` and on `window`. */
function trapStorage() {
  for (const target of [globalThis, globalThis.window]) {
    for (const name of STORAGE) {
      const previous = Object.getOwnPropertyDescriptor(target, name);
      Object.defineProperty(target, name, {
        configurable: true,
        get() {
          touched.push(name);
          return undefined;
        },
      });
      restore.push(() => {
        if (previous) Object.defineProperty(target, name, previous);
        else delete (target as unknown as Record<string, unknown>)[name];
      });
    }
  }
}

function captureFetch() {
  const events: Array<Record<string, any>> = [];
  const metrics: Array<Record<string, any>> = [];
  const fetchImpl = (async (_input: RequestInfo | URL, request?: RequestInit) => {
    const body = JSON.parse(String(request?.body));
    events.push(...(body.batch ?? []));
    metrics.push(...(body.metrics ?? []));
    return new Response(JSON.stringify({ success: true }), { status: 200 });
  }) as typeof fetch;
  return { events, metrics, fetchImpl };
}

let dom: ReturnType<typeof installDom>;

beforeEach(() => {
  dom = installDom({ href: "https://app.example/a" });
  dom.cookies.raw = EARLIER_COOKIES;
  globalThis.history = {
    pushState(_state: unknown, _title: string, url?: string) {
      (globalThis.location as unknown as URL).href = new URL(String(url), location.href).href;
    },
    replaceState() {},
  } as unknown as History;
  trapStorage();
});

afterEach(() => {
  resetWebAnalyticsForTests();
  for (const undo of restore.reverse()) undo();
  restore = [];
  touched = [];
  dom.uninstall();
});

function expectDeviceUntouched() {
  expect(dom.cookies.reads).toBe(0);
  expect(dom.cookies.writes).toEqual([]);
  expect(dom.cookies.raw).toBe(EARLIER_COOKIES);
  expect(touched).toEqual([]);
}

describe("without cookies", () => {
  test("no signal, identify or navigation touches device storage", async () => {
    const { events, metrics, fetchImpl } = captureFetch();
    const a = init({
      writeKey: "wk",
      host: "http://collector.test",
      flushIntervalMs: 0,
      fetchImpl,
    });
    a.events.identify({ userId: "u9" });
    a.events.track({ event: "Opened" });
    a.metrics.record("web.vital.lcp", 1200);
    a.metrics.recordMany([{ name: "web.batch", value: 1 }]);
    dom.dispatchDocument("click", {
      target: {
        tagName: "BUTTON",
        id: "go",
        className: "",
        classList: [],
        parentElement: null,
        innerText: "Go",
        closest: () => null,
        getAttribute: () => null,
      },
    } as unknown as Event);
    await a.flush();
    history.pushState({}, "", "/b");
    await a.flush();
    a.close();

    expect(events.map((event) => event.event ?? event.type)).toEqual(
      expect.arrayContaining(["identify", "Opened", "Click", "page"]),
    );
    for (const event of events) {
      expect(event.context).toMatchObject({ anonymousIdScope: "page", cookieless: true });
    }
    expect(metrics.length).toBeGreaterThanOrEqual(2);
    for (const metric of metrics) {
      expect(metric.attributes).toMatchObject({ anonymousIdScope: "page", cookieless: true });
    }
    expectDeviceUntouched();
  });

  test("one page load keeps its ids across client-side navigations", async () => {
    const { events, fetchImpl } = captureFetch();
    const opts = {
      writeKey: "wk",
      host: "http://collector.test",
      flushIntervalMs: 0,
      fetchImpl,
      cookies: false,
    };
    const a = init(opts);
    await a.flush();
    a.events.identify({ userId: "u9" });
    history.pushState({}, "", "/b");
    // A client-side router can run the page's init script again.
    expect(init(opts)).toBe(a);
    history.pushState({}, "", "/c");
    await a.flush();

    const pages = events.filter((event) => event.type === "page");
    expect(pages.map((page) => page.properties.path)).toEqual(["/a", "/b", "/c"]);
    expect(new Set(pages.map((page) => page.anonymousId)).size).toBe(1);
    expect(pages[0]!.anonymousId).toMatch(/^[0-9a-f-]{36}$/i);
    expect(pages.map((page) => page.userId)).toEqual([undefined, "u9", "u9"]);
    a.close();

    // A new page load starts over.
    const b = init(opts);
    await b.flush();
    b.close();
    const next = events.filter((event) => event.type === "page").at(-1)!;
    expect(next.anonymousId).not.toBe(pages[0]!.anonymousId);
    expect(next.userId).toBeUndefined();
    expectDeviceUntouched();
  });

  test("the session starts once and rolls over after 30 minutes", () => {
    const originalNow = Date.now;
    const start = 1_700_000_000_000;
    let now = start;
    Date.now = () => now;
    try {
      const identity = createIdentity();
      now += 60_000;
      identity.touchSession();
      expect(identity.sessionStarted).toBe(start);
      now = start + 1_801_000;
      identity.touchSession();
      expect(identity.sessionStarted).toBe(now);
    } finally {
      Date.now = originalNow;
    }
    expectDeviceUntouched();
  });

  test("only cookies: true turns cookies on", () => {
    for (const cookies of [undefined, false]) {
      init({ host: "http://collector.test", flushIntervalMs: 0, cookies }).close();
    }
    expectDeviceUntouched();
    init({ host: "http://collector.test", flushIntervalMs: 0, cookies: true }).close();
    expect(dom.cookies.writes.some((write) => write.startsWith("sk_session_started="))).toBe(true);
  });

  test("an anonymous id the caller sets is not marked for replacement", async () => {
    const { events, fetchImpl } = captureFetch();
    const a = init({ host: "http://collector.test", flushIntervalMs: 0, fetchImpl });
    a.events.track({ event: "Own id", anonymousId: "install-1" });
    await a.flush();
    a.close();
    const own = events.find((event) => event.event === "Own id")!;
    expect(own.anonymousId).toBe("install-1");
    expect(own.context.cookieless).toBe(true);
    expect(own.context).not.toHaveProperty("anonymousIdScope");
  });
});
