import { describe, expect, test } from "bun:test";
import { loadPanelConfig } from "../src/config";
import { assertInstanceName, RESERVED_INSTANCES } from "../src/instance";
import {
  RESERVED_INSTANCES as COLLECTOR_RESERVED_INSTANCES,
} from "../../collector/src/instance";

describe("panel instance config", () => {
  test("defaults to the collector's local instance", () => {
    expect(loadPanelConfig({ PANEL_REPO: "/tmp/product-panel" }).instance).toBe("local");
  });

  test("normalizes configured instance names to lowercase", () => {
    expect(loadPanelConfig({ PANEL_INSTANCE: "Roast" }).instance).toBe("roast");
    expect(assertInstanceName("Hurl")).toBe("hurl");
  });

  test("reserves the same DuckDB names as the collector", () => {
    expect([...RESERVED_INSTANCES].sort()).toEqual(
      [...COLLECTOR_RESERVED_INSTANCES].sort(),
    );
  });
});
