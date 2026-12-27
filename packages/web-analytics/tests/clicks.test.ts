import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { init, resetWebAnalyticsForTests, type WebInstruments } from "../src/index.ts";
import { createIdentity } from "../src/identity.ts";
import { bindClicks } from "../src/instrument/clicks.ts";
import { installDom } from "./dom.ts";

class StubElement {
  readonly nodeType = 1;
  readonly tagName: string;
  readonly children: StubElement[] = [];
  readonly childNodes: Array<StubElement | { nodeType: 3; textContent: string }> = [];
  parentElement: StubElement | null = null;
  id: string;
  classList: string[];
  className: string;
  textContent: string;
  innerText?: string;
  private readonly attributes: Record<string, string>;

  constructor(
    tag: string,
    opts: {
      id?: string;
      class?: string[];
      text?: string;
      innerText?: string;
      useInnerText?: boolean;
      attributes?: Record<string, string>;
    } = {},
  ) {
    this.tagName = tag.toUpperCase();
    this.id = opts.id ?? "";
    this.classList = opts.class ?? [];
    this.className = this.classList.join(" ");
    this.textContent = opts.text ?? "";
    this.innerText =
      opts.useInnerText === false ? undefined : opts.innerText ?? opts.text ?? "";
    if (opts.text) {
      this.childNodes.push({ nodeType: 3, textContent: opts.text });
    }
    this.attributes = opts.attributes ?? {};
  }

  append(child: StubElement): StubElement {
    child.parentElement = this;
    this.children.push(child);
    this.childNodes.push(child);
    return child;
  }

  getAttribute(name: string): string | null {
    return this.attributes[name] ?? null;
  }

  hasAttribute(name: string): boolean {
    return Object.hasOwn(this.attributes, name);
  }

  closest(selector: string): StubElement | null {
    // oxlint-disable-next-line no-this-alias
    for (let element: StubElement | null = this; element; element = element.parentElement) {
      if (selector === "a[href]" && element.tagName === "A" && element.getAttribute("href")) {
        return element;
      }
      if (
        selector === "input[type=password]" &&
        element.tagName === "INPUT" &&
        element.getAttribute("type")?.toLowerCase() === "password"
      ) {
        return element;
      }
    }
    return null;
  }
}

type PostedEvent = {
  event?: string;
  type?: string;
  properties?: Record<string, unknown>;
};

let dom: ReturnType<typeof installDom>;
let originalNow: typeof Date.now;
let now: number;

beforeEach(() => {
  dom = installDom({ href: "https://app.example/pricing" });
  originalNow = Date.now;
  now = 1_000;
  Date.now = () => now;
});

afterEach(() => {
  resetWebAnalyticsForTests();
  Date.now = originalNow;
  dom.uninstall();
});

function start(posted: PostedEvent[], instruments?: WebInstruments) {
  return init({
    instruments,
    host: "https://collector.example",
    flushIntervalMs: 0,
    fetchImpl: async (_url, request) => {
      const body = JSON.parse(String(request?.body)) as { batch?: PostedEvent[] };
      posted.push(...(body.batch ?? []));
      return new Response(null, { status: 200 });
    },
  });
}

async function startPage(posted: PostedEvent[], instruments?: WebInstruments) {
  const client = start(posted, instruments);
  now = 2_000;
  await Promise.resolve();
  return client;
}

describe("click instrumentation", () => {
  test("click records timings, outbound link, and DOM path", async () => {
    const posted: PostedEvent[] = [];
    const client = await startPage(posted);
    const html = new StubElement("html");
    const body = html.append(new StubElement("body"));
    const main = body.append(new StubElement("div", {
      id: "main",
      class: ["foo", "bar"],
    }));
    main.append(new StubElement("span"));
    const link = main.append(new StubElement("a", {
      id: "go",
      class: ["btn", "primary"],
      text: "Go hidden",
      innerText: "Go",
      attributes: {
        href: "https://other.example/x",
        name: "pricing-cta",
      },
    }));

    now = 2_040;
    dom.dispatchDocument("click", { target: link } as unknown as Event);
    await client.flush();

    const click = posted.find((event) => event.event === "Click");
    expect(click).toMatchObject({
      event: "Click",
      properties: {
        tag: "a",
        id: "go",
        name: "pricing-cta",
        class: "btn primary",
        text: "Go",
        href: "https://other.example/x",
        path: "/pricing",
        outbound: true,
        pageMs: 40,
        sessionMs: 1_040,
      },
    });
    expect(click?.properties?.domPath).toEqual([
      { tag: "html", id: null, class: [], index: 0 },
      { tag: "body", id: null, class: [], index: 0 },
      { tag: "div", id: "main", class: ["foo", "bar"], index: 0 },
      { tag: "a", id: "go", class: ["btn", "primary"], index: 1 },
    ]);
  });

  test("clicks: false sends no Click but keeps page views", async () => {
    const posted: PostedEvent[] = [];
    const client = await startPage(posted, { clicks: false });
    const link = new StubElement("a", {
      text: "Someone's name",
      attributes: { href: "/members/1" },
    });

    dom.dispatchDocument("click", { target: link } as unknown as Event);
    await client.flush();

    expect(posted.filter((event) => event.event === "Click")).toHaveLength(0);
    expect(posted.filter((event) => event.type === "page")).toHaveLength(1);
  });

  test("password targets and clicks inside them are ignored", async () => {
    const posted: PostedEvent[] = [];
    const client = await startPage(posted);
    const password = new StubElement("input", {
      attributes: { type: "password" },
    });
    const inside = password.append(new StubElement("span", { text: "secret" }));

    dom.dispatchDocument("click", { target: password } as unknown as Event);
    dom.dispatchDocument("click", { target: inside } as unknown as Event);
    await client.flush();

    expect(posted.filter((event) => event.event === "Click")).toHaveLength(0);
  });

  test("text fallback excludes hidden descendants", async () => {
    const posted: PostedEvent[] = [];
    const client = await startPage(posted);
    const button = new StubElement("button", { useInnerText: false });
    button.append(new StubElement("span", { text: "Visible" }));
    button.append(new StubElement("span", {
      text: "Hidden",
      attributes: { hidden: "" },
    }));

    dom.dispatchDocument("click", { target: button } as unknown as Event);
    await client.flush();

    expect(posted.find((event) => event.event === "Click")?.properties?.text).toBe(
      "Visible",
    );
  });

  test("huge class lists still flush under the single-item byte budget", async () => {
    const posted: PostedEvent[] = [];
    const client = await startPage(posted);
    const classToken = "😀".repeat(80);
    let target = new StubElement("html", {
      class: Array.from({ length: 30 }, (_, index) => `${classToken}${index}`),
    });
    for (let index = 0; index < 39; index += 1) {
      target = target.append(new StubElement(index === 38 ? "button" : "div", {
        class: Array.from({ length: 30 }, (_, token) => `${classToken}${token}`),
      }));
    }

    dom.dispatchDocument("click", { target } as unknown as Event);
    await client.flush();

    const click = posted.find((event) => event.event === "Click");
    expect(click).toBeDefined();
    expect(new TextEncoder().encode(JSON.stringify(click)).length).toBeLessThanOrEqual(32_768);
    const path = click?.properties?.domPath as Array<{ class: string[] }>;
    expect(path.length).toBeLessThanOrEqual(32);
    expect(path.at(-1)?.class.length).toBeLessThanOrEqual(8);
    expect(path.every((step) => step.class.every((token) => [...token].length <= 64))).toBe(true);
    expect(path[0]?.class).toEqual([]);
  });

  test("a click that cannot fit is skipped before enqueue", () => {
    const tracked: unknown[] = [];
    const stop = bindClicks({
      events: {
        track(body) {
          tracked.push(body);
        },
      },
    }, createIdentity());
    const target = new StubElement("button", {
      id: "x".repeat(40_000),
      text: "oversized",
    });

    dom.dispatchDocument("click", { target } as unknown as Event);
    stop();

    expect(tracked).toHaveLength(0);
  });
});
