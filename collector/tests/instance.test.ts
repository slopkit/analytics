import { describe, expect, test } from "bun:test";
import { loadConfig } from "../src/config";
import {
  assertInstanceName,
  invertMap,
  parseInstanceMap,
} from "../src/instance";

describe("assertInstanceName", () => {
  test("accepts roast and root", () => {
    expect(assertInstanceName("roast")).toBe("roast");
    expect(assertInstanceName("root")).toBe("root");
  });
  test("rejects reserved and illegal names", () => {
    expect(() => assertInstanceName("main")).toThrow();
    expect(() => assertInstanceName("cache")).toThrow();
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
});
