import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { init, pageStartedAtMs, resetWebAnalyticsForTests } from "../src/index.ts";
import { installDom, installHistory } from "./dom.ts";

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
    globalThis.history = { pushState() {}, replaceState() {} } as unknown as History;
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

  describe("the title of a page reached without a full load", () => {
    type Page = {
      timestamp: string;
      properties: Record<string, string>;
      context: { page: Record<string, string>; campaign?: Record<string, string> };
    };
    const realNow = Date.now;
    let dom: ReturnType<typeof installDom>;
    let pages: Page[];

    beforeEach(() => {
      dom = installDom({ href: "https://app.example/a" });
      document.title = "A";
      installHistory();
      pages = [];
    });
    afterEach(() => {
      Date.now = realNow;
      resetWebAnalyticsForTests();
      dom.uninstall();
    });

    /** Starts the SDK with the first page sent and forgotten. */
    async function start(flushIntervalMs = 0) {
      const a = init({
        writeKey: "wk",
        host: "http://collector.test",
        flushIntervalMs,
        fetchImpl: async (_i, init) => {
          const body = JSON.parse(String(init?.body));
          pages.push(...(body.batch ?? []).filter((e: { type: string }) => e.type === "page"));
          return new Response("{}", { status: 200 });
        },
      });
      await a.flush();
      expect(pages.map((p) => p.properties.title)).toEqual(["A"]);
      pages.length = 0;
      return a;
    }
    const titles = (): unknown[][] => pages.map((p) => [p.properties.path, p.properties.title]);

    /** Back and forward move the address before the router renders. */
    function traverse(url: string) {
      const at = globalThis.location as unknown as URL;
      at.href = new URL(url, at.href).href;
      dom.dispatchWindow("popstate", new Event("popstate"));
    }

    test("is the new page's when the router sets it after pushState", async () => {
      const a = await start(10);
      history.pushState({}, "", "/b");
      // Astro shows the old title during pushState and the new one after it.
      document.title = "B";
      await Bun.sleep(120);
      expect(titles()).toEqual([["/b", "B"]]);
      expect(pages[0]!.context.page).toEqual(pages[0]!.properties);
      a.close();
    });

    test("is waited for while back fetches the page, and the time is the navigation's", async () => {
      const a = await start(10);
      const before = Date.now();
      traverse("/b");
      const after = Date.now();
      await Bun.sleep(150);
      expect(pages).toEqual([]);
      document.title = "B";
      await Bun.sleep(120);
      expect(titles()).toEqual([["/b", "B"]]);
      const at = Date.parse(pages[0]!.timestamp);
      expect(at).toBeGreaterThanOrEqual(before);
      expect(at).toBeLessThanOrEqual(after);
      expect(pageStartedAtMs()).toBe(at);
      a.close();
    });

    test("is the shared one when it has not changed for 5 seconds", async () => {
      const a = await start(10);
      const now = realNow();
      Date.now = () => now;
      history.pushState({}, "", "/b");
      Date.now = () => now + 4_900;
      await Bun.sleep(120);
      expect(pages).toEqual([]);
      Date.now = () => now + 5_000;
      await Bun.sleep(120);
      expect(titles()).toEqual([["/b", "A"]]);
      a.close();
    });

    test("is the page's own, not the next page's, when the router sets it first", async () => {
      const a = await start();
      for (const name of ["b", "c", "d"]) {
        document.title = name.toUpperCase();
        history.pushState({}, "", `/${name}`);
      }
      await a.flush();
      expect(titles()).toEqual([
        ["/b", "B"],
        ["/c", "C"],
        ["/d", "D"],
      ]);
      a.close();
    });

    test("set first is sent after 1 second, before a lazy next route changes it", async () => {
      const a = await start(10);
      const now = realNow();
      Date.now = () => now;
      document.title = "B";
      history.pushState({}, "", "/b");
      Date.now = () => now + 900;
      await Bun.sleep(120);
      expect(pages).toEqual([]);
      Date.now = () => now + 1_000;
      await Bun.sleep(120);
      expect(titles()).toEqual([["/b", "B"]]);
      a.close();
    });

    test("is waited for when the page before has renamed itself", async () => {
      const a = await start(10);
      document.title = "(3) A";
      history.pushState({}, "", "/b");
      await Bun.sleep(120);
      expect(pages).toEqual([]);
      document.title = "B";
      await Bun.sleep(120);
      expect(titles()).toEqual([["/b", "B"]]);
      a.close();
    });

    test("is waited for while a lazy route leaves it empty", async () => {
      const a = await start(10);
      history.pushState({}, "", "/b");
      document.title = "";
      await Bun.sleep(120);
      expect(pages).toEqual([]);
      document.title = "B";
      await Bun.sleep(120);
      expect(titles()).toEqual([["/b", "B"]]);
      a.close();
    });

    test("is not the page's before when a new page changes its query at once", async () => {
      const a = await start();
      history.pushState({}, "", "/b");
      history.replaceState({}, "", "/b?tab=1");
      await a.flush();
      expect(titles()).toEqual([
        ["/b", undefined],
        ["/b", undefined],
      ]);
      a.close();
    });

    test("is left out, not wrong, when the next navigation comes first", async () => {
      const a = await start();
      traverse("/b");
      traverse("/c?utm_source=news");
      document.title = "C";
      await a.flush();
      expect(titles()).toEqual([
        ["/b", undefined],
        ["/c", "C"],
      ]);
      // The first page keeps its own address and campaign.
      expect(pages[0]!.context.page.path).toBe("/b");
      expect(pages[0]!.context.campaign).toBeUndefined();
      expect(pages[1]!.context.campaign).toEqual({ utm_source: "news" });
      a.close();
    });

    test("is kept when only the query string changed", async () => {
      const a = await start();
      history.replaceState({}, "", "/a?q=x");
      history.replaceState({}, "", "/a?q=xy");
      await a.flush();
      expect(titles()).toEqual([
        ["/a", "A"],
        ["/a", "A"],
      ]);
      a.close();
    });

    test("does not hold the page back when the tab is hidden or left", async () => {
      for (const type of ["visibilitychange", "pagehide"] as const) {
        const a = await start();
        history.pushState({}, "", `/${type}`);
        // A link click queues one, so the last flush has something to send.
        a.events.track({ event: "Click" });
        await dom.hide(type);
        expect(titles()).toEqual([[`/${type}`, undefined]]);
        a.close();
        history.replaceState({}, "", "/a");
        pages.length = 0;
      }
    });

    test("does not hold the page back while an earlier flush is in flight", async () => {
      let answer = () => {};
      const sent: string[] = [];
      const a = init({
        writeKey: "wk",
        host: "http://collector.test",
        flushIntervalMs: 0,
        fetchImpl: (_i, init) => {
          for (const event of JSON.parse(String(init?.body)).batch) {
            if (event.type === "page") sent.push(event.properties.path);
          }
          return new Promise((resolve) => {
            answer = () => resolve(new Response("{}", { status: 200 }));
          });
        },
      });
      await Promise.resolve();
      void a.flush();
      await Promise.resolve();
      expect(sent).toEqual(["/a"]);
      history.pushState({}, "", "/b");
      await dom.hide("pagehide");
      expect(sent).toEqual(["/a", "/b"]);
      answer();
      a.close();
    });

    test("does not lose or repeat the page when the client closes", async () => {
      const a = await start(10);
      history.pushState({}, "", "/b");
      a.close();
      document.title = "B";
      await Bun.sleep(120);
      expect(titles()).toEqual([["/b", undefined]]);
    });
  });
});
