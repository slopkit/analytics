import { expect, test } from "bun:test";
import { notifyInstancePanels } from "../src/notify.ts";

test("notifies the writer instance and root only", async () => {
  const hits: string[] = [];
  const fetchImpl = (async (url: string | URL) => {
    hits.push(String(url));
    return new Response(null, { status: 204 });
  }) as unknown as typeof fetch;
  await notifyInstancePanels(
    new Map([
      ["roast", "http://roast/internal/notify"],
      ["hurl", "http://hurl/internal/notify"],
      ["root", "http://root/internal/notify"],
    ]),
    "roast",
    fetchImpl,
  );
  expect(hits.sort()).toEqual([
    "http://roast/internal/notify",
    "http://root/internal/notify",
  ]);
});

test("sends the internal token header when configured", async () => {
  const headersSeen: HeadersInit[] = [];
  const fetchImpl = (async (_url: string | URL, init?: RequestInit) => {
    headersSeen.push(init?.headers ?? {});
    return new Response(null, { status: 202 });
  }) as unknown as typeof fetch;
  await notifyInstancePanels(
    new Map([["roast", "http://roast/internal/notify"]]),
    "roast",
    fetchImpl,
    { internalToken: "secret-token" },
  );
  expect(headersSeen).toHaveLength(1);
  expect(new Headers(headersSeen[0]).get("x-internal-token")).toBe("secret-token");
});

test("omits the internal token header when none is configured", async () => {
  const headersSeen: HeadersInit[] = [];
  const fetchImpl = (async (_url: string | URL, init?: RequestInit) => {
    headersSeen.push(init?.headers ?? {});
    return new Response(null, { status: 202 });
  }) as unknown as typeof fetch;
  await notifyInstancePanels(
    new Map([["roast", "http://roast/internal/notify"]]),
    "roast",
    fetchImpl,
  );
  expect(headersSeen).toHaveLength(1);
  expect(new Headers(headersSeen[0]).get("x-internal-token")).toBeNull();
});

test("a refused panel notify does not reject", async () => {
  const fetchImpl = (async () => {
    throw new TypeError("connection refused");
  }) as unknown as typeof fetch;
  await notifyInstancePanels(
    new Map([["roast", "http://roast/internal/notify"]]),
    "roast",
    fetchImpl,
    { log: () => {} },
  );
});

test("a panel that never answers is abandoned after the timeout", async () => {
  let aborted = false;
  const fetchImpl = ((_url: string | URL, init?: RequestInit) =>
    new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener("abort", () => {
        aborted = true;
        reject(init.signal?.reason);
      });
    })) as unknown as typeof fetch;
  const started = Date.now();
  await notifyInstancePanels(
    new Map([["roast", "http://roast/internal/notify"]]),
    "roast",
    fetchImpl,
    { timeoutMs: 50, log: () => {} },
  );
  expect(aborted).toBe(true);
  expect(Date.now() - started).toBeLessThan(1000);
});
