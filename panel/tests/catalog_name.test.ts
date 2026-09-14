import { describe, expect, test } from "bun:test";
import { decodeCatalogStem, encodeCatalogStem, viewName } from "../src/catalog_name";

test("Signed Up keeps the space", () => {
  expect(encodeCatalogStem("Signed Up")).toBe("Signed Up");
  expect(decodeCatalogStem("Signed Up")).toBe("Signed Up");
});

test("encodes percent first", () => {
  expect(encodeCatalogStem("a%b/c")).toBe("a%25b%2Fc");
  expect(decodeCatalogStem("a%25b%2Fc")).toBe("a%b/c");
});

test("view names are sql-safe", () => {
  expect(viewName("event", "Signed Up")).toBe("ev_signed_up");
  expect(viewName("metric", "checkout.latency")).toBe("m_checkout_latency");
});
