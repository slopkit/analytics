import { describe, expect, test } from "bun:test";
import { loadConfig } from "../src/config";
import {
  assertInstanceName,
  invertMap,
  parseInstanceMap,
} from "../src/instance";

describe("assertInstanceName", () => {
  test("accepts names and normalizes them to lowercase", () => {
    expect(assertInstanceName("roast")).toBe("roast");
    expect(assertInstanceName("root")).toBe("root");
    expect(assertInstanceName("Roast")).toBe("roast");
  });
  test("rejects reserved and illegal names", () => {
    for (const name of [
      "main",
      "cache",
      "_src",
      "temp",
      "system",
      "memory",
      "information_schema",
      "pg_catalog",
    ]) {
      expect(() => assertInstanceName(name)).toThrow();
      expect(() => assertInstanceName(name.toUpperCase())).toThrow();
    }
    expect(() => assertInstanceName("roast-1")).toThrow();
  });
});

describe("parseInstanceMap", () => {
  test("parses instance:value pairs", () => {
    const m = parseInstanceMap("roast:sk_a,root:sk_b");
    expect(m.get("roast")).toBe("sk_a");
    expect(m.get("root")).toBe("sk_b");
  });
  test("throws on duplicate key or instance", () => {
    expect(() => parseInstanceMap("roast:a,hurl:a")).toThrow();
    expect(() => parseInstanceMap("roast:a,roast:b")).toThrow();
    expect(() => parseInstanceMap("roast:a,Roast:b")).toThrow();
  });
});

describe("loadConfig instance maps", () => {
  test("WRITE_KEYS fills instanceByKey", () => {
    const cfg = loadConfig({
      COLLECTOR_WRITE_KEYS: "roast:sk_roast,root:sk_root",
    });
    expect(cfg.instanceByKey.get("sk_roast")).toBe("roast");
    expect(cfg.defaultInstance).toBe("local");
  });
  test("single WRITE_KEY maps to COLLECTOR_INSTANCE", () => {
    const cfg = loadConfig({
      COLLECTOR_WRITE_KEY: "only",
      COLLECTOR_INSTANCE: "laptop",
    });
    expect(cfg.instanceByKey.get("only")).toBe("laptop");
    expect(cfg.writeKeys.get("laptop")).toBe("only");
  });
  test("empty keys leave instanceByKey empty", () => {
    const cfg = loadConfig({});
    expect(cfg.instanceByKey.size).toBe(0);
    expect(cfg.defaultInstance).toBe("local");
  });
  test("rejects a served Quack token absent from the client token map", () => {
    expect(() =>
      loadConfig({
        COLLECTOR_INSTANCE: "local",
        COLLECTOR_QUACK_TOKENS: "roast:tok_roast",
      }),
    ).toThrow("served Quack token must be present");
  });
  test("ignores leftover COLLECTOR_QUACK_TOKEN when the token map is set", () => {
    const cfg = loadConfig({
      COLLECTOR_INSTANCE: "root",
      COLLECTOR_QUACK_TOKENS: "root:tok_root",
      COLLECTOR_QUACK_TOKEN: "panel-token",
    });
    expect(cfg.servedQuackToken).toBe("tok_root");
  });
});
