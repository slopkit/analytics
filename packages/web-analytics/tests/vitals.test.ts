import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { init, resetWebAnalyticsForTests } from "../src/index.ts";
import { installDom, installHistory } from "./dom.ts";

type Metric = { name: string; value: number; unit: string; attributes: Record<string, unknown> };
type Callback = (list: { getEntries(): PerformanceEntry[] }) => void;

const originalObserver = globalThis.PerformanceObserver;
const originalGetEntriesByType = performance.getEntriesByType;

let dom: ReturnType<typeof installDom>;
/** What reached the collector. No test here calls `flush`. */
let sent: Metric[];
/** Delivers entries to the SDK, as the browser does in a task of its own. */
let deliver: (...entries: PerformanceEntry[]) => void;
/** Entries the browser has measured and not delivered yet. */
let pending: PerformanceEntry[];

const lcp = (startTime: number) =>
  ({ entryType: "largest-contentful-paint", startTime }) as PerformanceEntry;
const shift = (value: number, startTime = 1, hadRecentInput = false) =>
  ({ entryType: "layout-shift", startTime, value, hadRecentInput }) as unknown as PerformanceEntry;
const input = (interactionId: number, duration: number, entryType = "event") =>
  ({ entryType, startTime: 50, duration, interactionId }) as unknown as PerformanceEntry;

function show(visibilityState: "visible" | "hidden") {
  (document as { visibilityState: string }).visibilityState = visibilityState;
}

async function start() {
  const client = init({
    host: "http://collector.test",
    flushIntervalMs: 0,
    instruments: { engagement: false, navigation: false },
    fetchImpl: async (_input, request) => {
      sent.push(...(JSON.parse(String(request?.body)).metrics ?? []));
      return new Response("{}", { status: 200 });
    },
  });
  await Promise.resolve();
  return client;
}

const named = (name: string) => sent.filter((metric) => metric.name === name);
const sentLcp = () => named("web.vital.lcp").map((metric) => metric.value);

beforeEach(() => {
  dom = installDom({ href: "https://app.example/pricing" });
  installHistory();
  sent = [];
  pending = [];
  globalThis.PerformanceObserver = class {
    static supportedEntryTypes = ["layout-shift"];
    constructor(callback: Callback) {
      deliver = (...entries) => callback({ getEntries: () => entries });
    }
    observe() {}
    disconnect() {}
    takeRecords() {
      return pending.splice(0);
    }
  } as unknown as typeof PerformanceObserver;
});

afterEach(() => {
  resetWebAnalyticsForTests();
  globalThis.PerformanceObserver = originalObserver;
  performance.getEntriesByType = originalGetEntriesByType;
  dom.uninstall();
});

describe("web.vital.lcp", () => {
  for (const type of ["visibilitychange", "pagehide"] as const) {
    test(`is the last entry, sent in the flush of ${type}`, async () => {
      await start();
      deliver(lcp(300));
      deliver(lcp(900), lcp(1234));
      await dom.hide(type);
      expect(named("web.vital.lcp")).toMatchObject([{ value: 1234, unit: "ms" }]);
    });
  }

  test("is not recorded while the page is shown", async () => {
    const client = await start();
    deliver(lcp(300));
    await client.flush();
    expect(sentLcp()).toEqual([]);
  });

  test("counts entries the browser has not delivered yet", async () => {
    await start();
    deliver(lcp(300));
    pending = [shift(0.2), lcp(1234)];
    await dom.hide("visibilitychange");
    expect(sentLcp()).toEqual([1234]);
    // Taken from the observer together with the LCP, so not delivered again.
    expect(named("web.vital.cls")).toMatchObject([{ value: 0.2, unit: "1" }]);
  });

  test("is recorded once, also after a return from the back/forward cache", async () => {
    await start();
    deliver(lcp(300));
    await dom.hide("pagehide");
    await dom.hide("visibilitychange");
    deliver(lcp(5000));
    await dom.hide("visibilitychange");
    await dom.hide("pagehide");
    expect(sentLcp()).toEqual([300]);
  });

  test("is not recorded for a page hidden before anything was painted", async () => {
    await start();
    await dom.hide("visibilitychange");
    deliver(lcp(5000));
    await dom.hide("pagehide");
    expect(sentLcp()).toEqual([]);
  });

  test("is not recorded for a page that was hidden when it loaded", async () => {
    show("hidden");
    await start();
    show("visible");
    deliver(lcp(5000));
    await dom.hide("visibilitychange");
    expect(sentLcp()).toEqual([]);
  });

  test("is not recorded when the page was hidden before the SDK started", async () => {
    performance.getEntriesByType = ((type: string) =>
      type === "visibility-state"
        ? [{ name: "hidden", startTime: 0 }, { name: "visible", startTime: 4000 }]
        : []) as typeof performance.getEntriesByType;
    await start();
    deliver(lcp(5000));
    await dom.hide("visibilitychange");
    expect(sentLcp()).toEqual([]);
  });

  test("keeps the host and path of the page that was loaded", async () => {
    await start();
    deliver(lcp(300), shift(0.1));
    history.pushState({}, "", "/next");
    await dom.hide("visibilitychange");
    expect(named("web.vital.lcp")[0]?.attributes).toMatchObject({
      host: "app.example",
      path: "/pricing",
    });
  });

  test("is not recorded once the client is closed", async () => {
    const client = await start();
    deliver(lcp(300));
    pending = [lcp(1234)];
    client.close();
    await dom.hide("visibilitychange");
    await dom.hide("pagehide");
    await Bun.sleep(0);
    expect(sentLcp()).toEqual([]);
    expect(pending).toHaveLength(1);
  });
});

describe("web.vital.cls", () => {
  const sentCls = () => named("web.vital.cls").map((metric) => metric.value);

  test("adds up the shifts that follow each other, and takes the worst such group", async () => {
    await start();
    deliver(shift(0.25, 100), shift(0.5, 900));
    // More than a second later: a group of its own.
    deliver(shift(0.125, 3000));
    await dom.hide("visibilitychange");
    expect(named("web.vital.cls")).toMatchObject([
      { value: 0.75, unit: "1", attributes: { host: "app.example", path: "/pricing" } },
    ]);
  });

  test("ends a group after five seconds", async () => {
    await start();
    deliver(...[0, 900, 1800, 2700, 3600, 4500, 5400].map((at) => shift(0.125, at)));
    await dom.hide("visibilitychange");
    expect(sentCls()).toEqual([0.75]);
  });

  test("leaves out shifts that the visitor caused", async () => {
    await start();
    deliver(shift(0.125, 100), shift(0.5, 200, true));
    await dom.hide("visibilitychange");
    expect(sentCls()).toEqual([0.125]);
  });

  test("is 0 for a page that did not shift", async () => {
    await start();
    await dom.hide("visibilitychange");
    expect(sentCls()).toEqual([0]);
  });

  test("is not recorded by a browser that cannot measure it", async () => {
    (PerformanceObserver as { supportedEntryTypes: readonly string[] }).supportedEntryTypes = [];
    await start();
    await dom.hide("visibilitychange");
    expect(sentCls()).toEqual([]);
  });

  test("is not recorded for a page that was hidden when it loaded", async () => {
    show("hidden");
    await start();
    await dom.hide("pagehide");
    expect(sentCls()).toEqual([]);
  });

  test("is recorded once", async () => {
    await start();
    deliver(shift(0.125));
    await dom.hide("visibilitychange");
    deliver(shift(0.5, 9000));
    await dom.hide("pagehide");
    expect(sentCls()).toEqual([0.125]);
  });
});

describe("web.vital.inp", () => {
  const interactionCount = Object.getOwnPropertyDescriptor(performance, "interactionCount");
  const sentInp = () => named("web.vital.inp").map((metric) => metric.value);

  afterEach(() => {
    if (interactionCount) Object.defineProperty(performance, "interactionCount", interactionCount);
    else delete (performance as { interactionCount?: number }).interactionCount;
  });

  test("is the slowest interaction", async () => {
    await start();
    deliver(input(7, 48), input(14, 200));
    deliver(input(21, 80));
    await dom.hide("visibilitychange");
    expect(named("web.vital.inp")).toMatchObject([
      { value: 200, unit: "ms", attributes: { host: "app.example", path: "/pricing" } },
    ]);
  });

  test("leaves out events that are no interaction, such as moving the mouse", async () => {
    await start();
    deliver(input(0, 900), input(7, 48));
    await dom.hide("visibilitychange");
    expect(sentInp()).toEqual([48]);
  });

  test("leaves out one slow interaction for every 50", async () => {
    Object.defineProperty(performance, "interactionCount", { configurable: true, value: 60 });
    await start();
    // One click is several events; they count once.
    deliver(input(7, 900), input(7, 880), input(14, 120), input(21, 80));
    await dom.hide("visibilitychange");
    expect(sentInp()).toEqual([120]);
  });

  test("is the first input when every interaction was fast", async () => {
    await start();
    deliver(input(7, 16, "first-input"));
    await dom.hide("visibilitychange");
    expect(sentInp()).toEqual([16]);
  });

  test("waits for an interaction, and is recorded once", async () => {
    await start();
    await dom.hide("visibilitychange");
    expect(sentInp()).toEqual([]);
    deliver(input(7, 56));
    await dom.hide("visibilitychange");
    deliver(input(14, 300));
    await dom.hide("pagehide");
    expect(sentInp()).toEqual([56]);
  });
});

test("fcp and ttfb are recorded as soon as they are known", async () => {
  const client = await start();
  deliver(
    { entryType: "paint", name: "first-paint", startTime: 90 } as PerformanceEntry,
    { entryType: "paint", name: "first-contentful-paint", startTime: 100 } as PerformanceEntry,
    { entryType: "navigation", startTime: 0, responseStart: 20 } as unknown as PerformanceEntry,
  );
  await client.flush();
  expect(sent.map(({ name, value, unit }) => [name, value, unit])).toEqual([
    ["web.vital.fcp", 100, "ms"],
    ["web.vital.ttfb", 20, "ms"],
  ]);
});
