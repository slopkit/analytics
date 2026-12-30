import { describe, expect, test } from "bun:test";
import { collectorEnv, panelEnv } from "../src/env.ts";

describe("local env", () => {
  test("collector writes the store in the working tree", () => {
    const env = collectorEnv("/tmp/pages", {});
    expect(env.COLLECTOR_DUCKDB_PATH).toBe("/tmp/pages/collector.duckdb");
    expect(env.COLLECTOR_HTTP_HOST).toBe("127.0.0.1");
    expect(env.COLLECTOR_HTTP_PORT).toBe("7410");
    expect(env.COLLECTOR_INSTANCE).toBe("local");
    expect(env.COLLECTOR_QUACK_TOKENS).toBe("local:panel-token");
  });

  test("the panel gets that collector's token and a local port", () => {
    const env = panelEnv({});
    expect(env.RAT_QUACK_TOKEN).toBe("panel-token");
    expect(env.GAWK_HTTP_HOST).toBe("127.0.0.1");
    expect(env.GAWK_HTTP_PORT).toBe("7411");
  });

  test("gawk does not load rat's DuckDB library", () => {
    expect(panelEnv({ LD_LIBRARY_PATH: "/rat/runtime" }).LD_LIBRARY_PATH).toBeUndefined();
  });

  test("does not override already set values", () => {
    expect(collectorEnv("/tmp/pages", { COLLECTOR_HTTP_PORT: "9" }).COLLECTOR_HTTP_PORT).toBe("9");
    expect(panelEnv({ GAWK_HTTP_PORT: "8" }).GAWK_HTTP_PORT).toBe("8");
  });
});
