import { describe, expect, test } from "bun:test";
import { loadConfig } from "../src/config";
import {
  assertInstanceName,
  digestWriteKeys,
  invertMap,
  keyDigest,
  MAX_AUTHORIZATION_LENGTH,
  parseInstanceMap,
  resolveInstance,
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
  test("WRITE_KEYS fills the digest list", () => {
    const cfg = loadConfig({
      COLLECTOR_WRITE_KEYS: "roast:sk_roast,root:sk_root",
    });
    expect(cfg.writeKeyDigests.map((entry) => entry.instance)).toEqual([
      "roast",
      "root",
    ]);
    expect(cfg.writeKeyDigests[0].digest.equals(keyDigest("sk_roast"))).toBe(true);
    expect(cfg.defaultInstance).toBe("local");
  });
  test("single WRITE_KEY maps to COLLECTOR_INSTANCE", () => {
    const cfg = loadConfig({
      COLLECTOR_WRITE_KEY: "only",
      COLLECTOR_INSTANCE: "laptop",
    });
    expect(cfg.writeKeyDigests).toHaveLength(1);
    expect(cfg.writeKeyDigests[0].instance).toBe("laptop");
    expect(cfg.writeKeyDigests[0].digest.equals(keyDigest("only"))).toBe(true);
  });
  test("empty keys leave the digest list empty", () => {
    const cfg = loadConfig({});
    expect(cfg.writeKeyDigests).toHaveLength(0);
    expect(cfg.defaultInstance).toBe("local");
  });
  test("reads the panel internal token and defaults to none", () => {
    expect(loadConfig({}).panelInternalToken).toBe("");
    expect(
      loadConfig({ COLLECTOR_PANEL_INTERNAL_TOKEN: "secret-token" }).panelInternalToken,
    ).toBe("secret-token");
  });
  test("rate limits default on and can be disabled with 0", () => {
    const cfg = loadConfig({});
    expect(cfg.rateLimitPerKey).toBe(100);
    expect(cfg.rateLimitPerSource).toBe(50);
    expect(cfg.trustProxy).toBe(false);

    const off = loadConfig({
      COLLECTOR_RATE_LIMIT_PER_KEY: "0",
      COLLECTOR_RATE_LIMIT_PER_SOURCE: "0",
      COLLECTOR_TRUST_PROXY: "1",
    });
    expect(off.rateLimitPerKey).toBe(0);
    expect(off.rateLimitPerSource).toBe(0);
    expect(off.trustProxy).toBe(true);
  });
  test("rejects a negative or non-numeric rate limit", () => {
    expect(() =>
      loadConfig({ COLLECTOR_RATE_LIMIT_PER_KEY: "-1" }),
    ).toThrow("COLLECTOR_RATE_LIMIT_PER_KEY");
    expect(() =>
      loadConfig({ COLLECTOR_RATE_LIMIT_PER_SOURCE: "fast" }),
    ).toThrow("COLLECTOR_RATE_LIMIT_PER_SOURCE");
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

describe("digest write keys", () => {
  test("digests are sha256 of the raw key", () => {
    const entries = digestWriteKeys(new Map([["roast", "sk_roast"]]));
    expect(entries).toHaveLength(1);
    expect(entries[0].digest).toHaveLength(32);
    expect(entries[0].digest.toString("hex")).toBe(keyDigest("sk_roast").toString("hex"));
  });
});

describe("resolveInstance", () => {
  const digests = digestWriteKeys(
    new Map([
      ["roast", "sk_a"],
      ["root", "sk_ab"],
    ]),
  );

  test("an empty digest list keeps the open local path", () => {
    expect(resolveInstance(null, [], "laptop")).toEqual({
      ok: true,
      instance: "laptop",
    });
    expect(resolveInstance("Basic anything", [], "laptop")).toEqual({
      ok: true,
      instance: "laptop",
    });
  });

  test("resolves a presented key to its instance", () => {
    const auth = `Basic ${Buffer.from("sk_ab:").toString("base64")}`;
    expect(resolveInstance(auth, digests, "local")).toEqual({
      ok: true,
      instance: "root",
    });
  });

  test("accepts a key without the trailing colon or password", () => {
    const auth = `Basic ${Buffer.from("sk_a:secret").toString("base64")}`;
    expect(resolveInstance(auth, digests, "local")).toEqual({
      ok: true,
      instance: "roast",
    });
  });

  test("rejects unknown keys, missing headers, and non-Basic schemes", () => {
    const unknown = `Basic ${Buffer.from("sk_z:").toString("base64")}`;
    expect(resolveInstance(unknown, digests, "local")).toEqual({ ok: false });
    expect(resolveInstance(null, digests, "local")).toEqual({ ok: false });
    expect(resolveInstance("Bearer sk_a", digests, "local")).toEqual({
      ok: false,
    });
  });

  test("rejects an oversized header before decoding", () => {
    const auth = `Basic ${"a".repeat(MAX_AUTHORIZATION_LENGTH)}`;
    expect(resolveInstance(auth, digests, "local")).toEqual({ ok: false });
  });

  test("malformed base64 is a rejection, not a throw", () => {
    expect(resolveInstance("Basic %%%", digests, "local")).toEqual({
      ok: false,
    });
  });
});
