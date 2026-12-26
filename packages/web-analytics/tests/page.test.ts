import { afterEach, describe, expect, test } from "bun:test";
import { init, resetWebAnalyticsForTests } from "../src/index";
import { installDom, installHistory } from "./dom";

afterEach(() => resetWebAnalyticsForTests());

describe("page instrumentation", () => {
  test("init sends page and a later pushState sends another page", async () => {
    const dom = installDom({ href: "https://app.example/a" });
    const historyCalls: string[] = [];
    installHistory((url) => historyCalls.push(url));
    const pages: unknown[] = [];
    const a = init({
      writeKey: "wk",
      host: "http://collector.test",
      flushIntervalMs: 0,
      fetchImpl: async (_i, init) => {
        const body = JSON.parse(String(init?.body));
        if (body.batch) {
          pages.push(...body.batch.filter((e: { type: string }) => e.type === "page"));
        }
        return new Response(JSON.stringify({ success: true }), { status: 200 });
      },
    });
    await a.flush();
    expect(pages).toHaveLength(1);
    history.pushState({}, "", "/b");
    await a.flush();
    expect(pages).toHaveLength(2);
    expect(historyCalls).toEqual(["/b"]);
    a.close();
    history.pushState({}, "", "/c");
    await a.flush();
    expect(pages).toHaveLength(2);
    dom.uninstall();
  });

  test("second init does not send a second automatic page", async () => {
    const dom = installDom();
    globalThis.history = { pushState() {}, replaceState() {} } as History;
    let pages = 0;
    const opts = {
      writeKey: "wk",
      host: "http://collector.test",
      flushIntervalMs: 0,
      fetchImpl: async (_i: RequestInfo | URL, init?: RequestInit) => {
        const body = JSON.parse(String(init?.body));
        if (body.batch) {
          pages += body.batch.filter((e: { type: string }) => e.type === "page").length;
        }
        return new Response(JSON.stringify({ success: true }), { status: 200 });
      },
    };
    const a = init(opts);
    init(opts);
    await a.flush();
    expect(pages).toBe(1);
    a.close();
    dom.uninstall();
  });

  test("closing a stale client does not unbind the current client", async () => {
    const dom = installDom({ href: "https://app.example/a" });
    installHistory();
    let pages = 0;
    const opts = {
      writeKey: "wk",
      host: "http://collector.test",
      flushIntervalMs: 0,
      fetchImpl: async (_i: RequestInfo | URL, init?: RequestInit) => {
        const body = JSON.parse(String(init?.body));
        if (body.batch) {
          pages += body.batch.filter((e: { type: string }) => e.type === "page").length;
        }
        return new Response(JSON.stringify({ success: true }), { status: 200 });
      },
    };
    const a = init(opts);
    a.close();
    const b = init(opts);
    a.close();
    await b.flush();
    history.pushState({}, "", "/b");
    await b.flush();
    expect(pages).toBe(2);
    b.close();
    dom.uninstall();
  });

  test("a history call that keeps the address sends no page", async () => {
    const dom = installDom({ href: "https://app.example/a" });
    installHistory();
    const pages: string[] = [];
    const a = init({
      writeKey: "wk",
      host: "http://collector.test",
      flushIntervalMs: 0,
      fetchImpl: async (_i, init) => {
        const body = JSON.parse(String(init?.body));
        for (const event of body.batch ?? []) {
          if (event.type === "page") pages.push(event.properties.url);
        }
        return new Response(JSON.stringify({ success: true }), { status: 200 });
      },
    });
    await Promise.resolve();
    // Routers save the scroll position this way, several times a page.
    history.replaceState({ scrollY: 120 }, "");
    history.replaceState({ scrollY: 480 }, "", "/a");
    history.pushState({}, "", "/b");
    history.replaceState({ scrollY: 0 }, "", "/b");
    history.pushState({}, "", "/b");
    history.replaceState({}, "", "/b?tab=2");
    history.pushState({}, "", "/a");
    await a.flush();
    expect(pages).toEqual([
      "https://app.example/a",
      "https://app.example/b",
      "https://app.example/b?tab=2",
      "https://app.example/a",
    ]);
    a.close();
    dom.uninstall();
  });
});
