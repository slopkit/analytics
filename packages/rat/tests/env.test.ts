import { describe, expect, test } from "bun:test";
import { collectorEnv, panelEnv } from "../src/env.ts";

describe("local env", () => {
  test("collector writes the store in the working tree and notifies the local panel", () => {
    const env = collectorEnv("/tmp/pages", {});
    expect(env.COLLECTOR_DUCKDB_PATH).toBe("/tmp/pages/collector.duckdb");
    expect(env.COLLECTOR_HTTP_HOST).toBe("127.0.0.1");
    expect(env.COLLECTOR_HTTP_PORT).toBe("7410");
    expect(env.COLLECTOR_INSTANCE).toBe("local");
    expect(env.COLLECTOR_QUACK_TOKENS).toBe("local:panel-token");
    expect(env.COLLECTOR_PANEL_NOTIFY_URLS).toBe(
      "local:http://127.0.0.1:7411/internal/notify",
    );
    expect(env.COLLECTOR_PANEL_INTERNAL_TOKEN).toBe("panel-token");
  });

  test("panel reads that store and serves the working tree", () => {
    const env = panelEnv("/tmp/pages", {});
    expect(env.COLLECTOR_DUCKDB_PATH).toBe("/tmp/pages/collector.duckdb");
    expect(env.PANEL_REPO_DIR).toBe("/tmp/pages");
    expect(env.PANEL_INSTANCE).toBe("local");
    expect(env.PANEL_HTTP_HOST).toBe("127.0.0.1");
    expect(env.PANEL_HTTP_PORT).toBe("7411");
    expect(env.PANEL_QUACK_TOKEN).toBe("panel-token");
    expect(env.PANEL_INTERNAL_TOKEN).toBe("panel-token");
  });

  test("does not override already set values", () => {
    expect(collectorEnv("/tmp/pages", { COLLECTOR_HTTP_PORT: "9" }).COLLECTOR_HTTP_PORT).toBe("9");
    expect(panelEnv("/tmp/pages", { PANEL_HTTP_PORT: "8" }).PANEL_HTTP_PORT).toBe("8");
    expect(
      collectorEnv("/tmp/pages", { COLLECTOR_PANEL_INTERNAL_TOKEN: "other" })
        .COLLECTOR_PANEL_INTERNAL_TOKEN,
    ).toBe("other");
    expect(panelEnv("/tmp/pages", { PANEL_INTERNAL_TOKEN: "other" }).PANEL_INTERNAL_TOKEN).toBe(
      "other",
    );
  });
});
