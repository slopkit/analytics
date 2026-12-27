import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { init, resetWebAnalyticsForTests } from "../src/index.ts";
import { installDom } from "./dom.ts";

type Listener = (event: unknown) => void;

let dom: ReturnType<typeof installDom>;
let windowListeners: Map<string, Set<Listener>>;
let documentListeners: Map<string, Set<Listener>>;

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

function dispatch(
  target: Map<string, Set<Listener>>,
  type: string,
  event: unknown,
) {
  for (const listener of target.get(type) ?? []) listener(event);
}

function postedEvents(fetchCalls: Array<{ body?: string }>) {
  return fetchCalls.flatMap((call) => {
    const body = JSON.parse(call.body ?? "{}") as { batch?: unknown[] };
    return (body.batch ?? []) as Array<Record<string, unknown>>;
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
});

afterEach(() => {
  resetWebAnalyticsForTests();
  dom.uninstall();
});

function start(fetchCalls: Array<{ body?: string }>) {
  return init({
    host: "https://collector.example",
    flushIntervalMs: 0,
    fetchImpl: async (_url, request) => {
      fetchCalls.push(request as { body?: string });
      return new Response(null, { status: 200 });
    },
  });
}

describe("form and JavaScript error instrumentation", () => {
  test("form submit tracks id name action method and no field values", async () => {
    const fetchCalls: Array<{ body?: string }> = [];
    const client = start(fetchCalls);
    const Form = class {};
    globalThis.HTMLFormElement = Form as typeof HTMLFormElement;
    const form = {
      id: "signup",
      name: "signup",
      action: "/x",
      method: "post",
      elements: [{ name: "password", value: "secret" }],
    };
    Object.setPrototypeOf(form, Form.prototype);

    dispatch(documentListeners, "submit", { target: form });
    await client.flush();

    const event = postedEvents(fetchCalls).find(
      (item) => item.event === "Form Submitted",
    );
    expect(event).toMatchObject({
      event: "Form Submitted",
      properties: {
        id: "signup",
        name: "signup",
        action: "/x",
        method: "post",
      },
    });
    expect(JSON.stringify(event)).not.toContain("password");
    expect(JSON.stringify(event)).not.toContain("secret");
  });

  test("window error and unhandledrejection track JS Error", async () => {
    const fetchCalls: Array<{ body?: string }> = [];
    const client = start(fetchCalls);
    const stack = "x".repeat(2048);

    dispatch(windowListeners, "error", {
      message: "broken",
      filename: "/app.js",
      lineno: 12,
      colno: 7,
      error: { stack },
    });
    dispatch(windowListeners, "unhandledrejection", {
      reason: new Error("rejected"),
    });
    await client.flush();

    const events = postedEvents(fetchCalls).filter(
      (item) => item.event === "JS Error",
    );
    expect(events).toHaveLength(2);
    expect(events[0]).toMatchObject({
      event: "JS Error",
      properties: {
        message: "broken",
        filename: "/app.js",
        lineno: 12,
        colno: 7,
        stack: "x".repeat(1024),
        kind: "error",
      },
    });
    expect(events[1]).toMatchObject({
      properties: {
        message: "Error: rejected",
        kind: "unhandledrejection",
      },
    });
  });
});
