import { expect, test } from "bun:test";
import { notifyInstancePanels } from "../src/notify";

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
