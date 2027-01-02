import { afterEach, beforeEach, expect, test } from "bun:test";
import { init, resetWebAnalyticsForTests } from "../src/index.ts";
import { installDom, installHistory } from "./dom.ts";

type Metric = { name: string; value: number; attributes: Record<string, unknown> };

const originalNow = Date.now;
let dom: ReturnType<typeof installDom>;
let now: number;
/** What reached the collector. No test here calls `flush`. */
let sent: Metric[];

async function start() {
  const client = init({
    host: "http://collector.test",
    flushIntervalMs: 0,
    instruments: { vitals: false, navigation: false },
    fetchImpl: async (_input, request) => {
      sent.push(...(JSON.parse(String(request?.body)).metrics ?? []));
      return new Response("{}", { status: 200 });
    },
  });
  await Promise.resolve();
  return client;
}

const engaged = () =>
  sent
    .filter((metric) => metric.name === "web.engagement.ms")
    .map((metric) => [metric.attributes.path, metric.value]);

beforeEach(() => {
  dom = installDom({ href: "https://app.example/pricing" });
  installHistory();
  sent = [];
  now = 1_000;
  Date.now = () => now;
});

afterEach(() => {
  resetWebAnalyticsForTests();
  Date.now = originalNow;
  dom.uninstall();
});

for (const type of ["visibilitychange", "pagehide"] as const) {
  test(`the time in view is sent in the flush of ${type}`, async () => {
    await start();
    now += 1500;
    await dom.hide(type);
    expect(engaged()).toEqual([["/pricing", 1500]]);
  });
}

test("the time in view is sent once when both events fire", async () => {
  await start();
  now += 1500;
  await dom.hide("visibilitychange");
  await dom.hide("pagehide");
  expect(engaged()).toEqual([["/pricing", 1500]]);
});

test("a route change keeps the time of the page before it", async () => {
  await start();
  now += 800;
  history.pushState({}, "", "/next");
  now += 500;
  await dom.hide("visibilitychange");
  expect(engaged()).toEqual([["/pricing", 800], ["/next", 500]]);
});

test("time in the background does not count", async () => {
  (document as { visibilityState: string }).visibilityState = "hidden";
  await start();
  now += 5000;
  (document as { visibilityState: string }).visibilityState = "visible";
  dom.dispatchDocument("visibilitychange", new Event("visibilitychange"));
  now += 700;
  await dom.hide("visibilitychange");
  now += 9000;
  dom.dispatchDocument("visibilitychange", new Event("visibilitychange"));
  now += 300;
  await dom.hide("pagehide");
  expect(engaged()).toEqual([["/pricing", 700], ["/pricing", 300]]);
});
