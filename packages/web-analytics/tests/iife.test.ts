import { afterEach, expect, test } from "bun:test";
import { resetScriptOrigin, resolveHost } from "../src/host.ts";

const originalDocument = globalThis.document;

afterEach(() => {
  resetScriptOrigin();
  globalThis.document = originalDocument;
  delete (globalThis as { slopkit?: unknown }).slopkit;
});

test("the IIFE captures document.currentScript.src without reading the attribute", async () => {
  globalThis.document = {
    currentScript: {
      src: "https://collector.example/sdk.js",
      getAttribute() {
        throw new Error("getAttribute must not be called");
      },
    },
  } as unknown as Document;

  // @ts-expect-error -- the query makes Bun load a fresh copy of the module
  await import("../src/iife.ts?current-script-src");

  expect(resolveHost()).toBe("https://collector.example");
  expect((globalThis as { slopkit?: unknown }).slopkit).toBeDefined();
});
