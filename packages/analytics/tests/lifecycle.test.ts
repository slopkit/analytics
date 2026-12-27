import { describe, expect, test } from "bun:test";
import { bindPageLifecycle } from "../src/lifecycle.ts";
import { createAnalytics } from "../src/index.ts";

describe("bindPageLifecycle", () => {
  test("flushes on pagehide and hidden visibilitychange", () => {
    const hits: string[] = [];
    const flushQuiet = () => {
      hits.push("flush");
    };
    const listeners = new Map<string, EventListener>();
    const target = {
      visibilityState: "visible" as string,
      addEventListener(type: string, fn: EventListener) {
        listeners.set(type, fn);
      },
      removeEventListener(type: string) {
        listeners.delete(type);
      },
    };
    const prevDoc = globalThis.document;
    const prevWin = globalThis.window;
    globalThis.document = target as unknown as Document;
    globalThis.window = target as unknown as Window & typeof globalThis;
    try {
      const stop = bindPageLifecycle(flushQuiet);
      listeners.get("pagehide")?.(new Event("pagehide"));
      target.visibilityState = "hidden";
      listeners.get("visibilitychange")?.(new Event("visibilitychange"));
      expect(hits).toEqual(["flush", "flush"]);
      stop();
      expect(listeners.size).toBe(0);
    } finally {
      globalThis.document = prevDoc;
      globalThis.window = prevWin;
    }
  });
});

describe("createAnalytics timer", () => {
  test("flushIntervalMs > 0 posts without an explicit flush", async () => {
    let resolvePosted!: () => void;
    const posted = new Promise<void>((resolve) => {
      resolvePosted = resolve;
    });
    const analytics = createAnalytics({
      host: "http://collector.test",
      flushIntervalMs: 20,
      fetchImpl: async () => {
        resolvePosted();
        return new Response(JSON.stringify({ success: true }), { status: 200 });
      },
    });
    analytics.events.track({ event: "Tick", userId: "u1" });
    await posted;
    analytics.close();
  });
});
