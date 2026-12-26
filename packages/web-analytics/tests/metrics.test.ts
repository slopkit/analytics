import { afterEach, beforeEach, expect, test } from "bun:test";
import { installDom, installHistory } from "./dom";
import { init, resetWebAnalyticsForTests } from "../src";

type Listener = (...args: unknown[]) => void;

let dom: ReturnType<typeof installDom>;
let windowListeners: Map<string, Set<Listener>>;
let documentListeners: Map<string, Set<Listener>>;
let originalPerformanceObserver: typeof globalThis.PerformanceObserver | undefined;
let originalPerformanceNow: typeof performance.now;
let originalGetEntriesByType: typeof performance.getEntriesByType;

function addListener(
  target: Map<string, Set<Listener>>,
  type: string,
  listener: Listener,
) {
  let listeners = target.get(type);
  if (!listeners) {
    listeners = new Set();
    target.set(type, listeners);
  }
  listeners.add(listener);
}

function dispatch(target: Map<string, Set<Listener>>, type: string, event = {}) {
  for (const listener of target.get(type) ?? []) listener(event);
}

function postedMetrics(fetchCalls: Array<{ body?: string }>) {
  return fetchCalls.flatMap((call) => {
    const body = JSON.parse(call.body ?? "{}") as { metrics?: unknown[] };
    return (body.metrics ?? []) as Array<Record<string, unknown>>;
  });
}

beforeEach(() => {
  dom = installDom();
  windowListeners = new Map();
  documentListeners = new Map();
  window.addEventListener = ((type: string, listener: EventListenerOrEventListenerObject) => {
    addListener(windowListeners, type, listener as Listener);
  }) as typeof window.addEventListener;
  window.removeEventListener = ((type: string, listener: EventListenerOrEventListenerObject) => {
    windowListeners.get(type)?.delete(listener as Listener);
  }) as typeof window.removeEventListener;
  document.addEventListener = ((type: string, listener: EventListenerOrEventListenerObject) => {
    addListener(documentListeners, type, listener as Listener);
  }) as typeof document.addEventListener;
  document.removeEventListener = ((type: string, listener: EventListenerOrEventListenerObject) => {
    documentListeners.get(type)?.delete(listener as Listener);
  }) as typeof document.removeEventListener;
  Object.defineProperty(document, "documentElement", {
    configurable: true,
    value: {},
  });
  originalPerformanceObserver = globalThis.PerformanceObserver;
  originalPerformanceNow = performance.now;
  originalGetEntriesByType = performance.getEntriesByType;
});

afterEach(() => {
  resetWebAnalyticsForTests();
  globalThis.PerformanceObserver = originalPerformanceObserver;
  performance.now = originalPerformanceNow;
  performance.getEntriesByType = originalGetEntriesByType;
  dom.uninstall();
});

async function start(fetchCalls: Array<{ body?: string }>) {
  const client = init({
    host: "https://collector.example",
    flushIntervalMs: 0,
    fetchImpl: async (_url, request) => {
      fetchCalls.push(request as { body?: string });
      return new Response(null, { status: 200 });
    },
  });
  await Promise.resolve();
  return client;
}

test("scroll depth records ms value and percent attribute once per step", async () => {
  const fetchCalls: Array<{ body?: string }> = [];
  Object.defineProperty(document.documentElement, "scrollHeight", {
    configurable: true,
    value: 1000,
  });
  Object.assign(window, { innerHeight: 100, scrollY: 160 });
  performance.now = () => 5000;
  const client = await start(fetchCalls);

  dispatch(windowListeners, "scroll");
  await client.flush();
  dispatch(windowListeners, "scroll");
  await client.flush();
  Object.assign(window, { scrollY: 410 });
  dispatch(windowListeners, "scroll");
  await client.flush();

  const points = postedMetrics(fetchCalls).filter(
    (metric) => metric.name === "web.scroll.depth",
  );
  expect(points).toHaveLength(2);
  expect(points[0]).toMatchObject({
    value: 5000,
    unit: "ms",
    attributes: { percent: 25 },
  });
  expect(points[1]).toMatchObject({ attributes: { percent: 50 } });
});

test("engagement records visible ms on hide", async () => {
  const fetchCalls: Array<{ body?: string }> = [];
  let now = 0;
  const originalDateNow = Date.now;
  Date.now = () => now;
  const client = await start(fetchCalls);

  now = 1500;
  Object.defineProperty(document, "visibilityState", {
    configurable: true,
    value: "hidden",
  });
  dispatch(documentListeners, "visibilitychange");
  await client.flush();
  Date.now = originalDateNow;

  expect(postedMetrics(fetchCalls)).toContainEqual(
    expect.objectContaining({ name: "web.engagement.ms", value: 1500, unit: "ms" }),
  );
});

test("engagement timing resets after an SPA page change", async () => {
  const fetchCalls: Array<{ body?: string }> = [];
  let now = 1000;
  const originalDateNow = Date.now;
  Date.now = () => now;
  installHistory();
  const client = await start(fetchCalls);

  now = 1800;
  history.pushState({}, "", "/next");
  now = 2300;
  Object.defineProperty(document, "visibilityState", {
    configurable: true,
    value: "hidden",
  });
  dispatch(documentListeners, "visibilitychange");
  await client.flush();
  Date.now = originalDateNow;

  expect(postedMetrics(fetchCalls)).toContainEqual(
    expect.objectContaining({ name: "web.engagement.ms", value: 500, unit: "ms" }),
  );
});

test("vitals record the first LCP entry", async () => {
  const fetchCalls: Array<{ body?: string }> = [];
  let callback: ((list: { getEntries(): PerformanceEntry[] }) => void) | undefined;
  class StubPerformanceObserver {
    constructor(cb: (list: { getEntries(): PerformanceEntry[] }) => void) {
      callback ??= cb;
    }
    observe() {}
    disconnect() {}
  }
  globalThis.PerformanceObserver = StubPerformanceObserver as unknown as typeof PerformanceObserver;
  const client = await start(fetchCalls);

  callback?.({
    getEntries: () => [
      { entryType: "largest-contentful-paint", startTime: 1234 } as PerformanceEntry,
    ],
  });
  await client.flush();

  expect(postedMetrics(fetchCalls)).toContainEqual(
    expect.objectContaining({ name: "web.vital.lcp", value: 1234, unit: "ms" }),
  );
});

test("navigation duration records on load", async () => {
  const fetchCalls: Array<{ body?: string }> = [];
  performance.getEntriesByType = () => [{ duration: 800 }] as PerformanceEntryList;
  const client = await start(fetchCalls);

  dispatch(windowListeners, "load");
  await client.flush();

  expect(postedMetrics(fetchCalls)).toContainEqual(
    expect.objectContaining({ name: "web.navigation.duration", value: 800, unit: "ms" }),
  );
});
