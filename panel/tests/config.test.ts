import { describe, expect, test } from "bun:test";
import { loadPanelConfig } from "../src/config.ts";
import { assertInstanceName, RESERVED_INSTANCES } from "../src/instance.ts";
import {
  RESERVED_INSTANCES as COLLECTOR_RESERVED_INSTANCES,
} from "../../collector/src/instance.ts";

describe("panel instance config", () => {
  test("defaults to the collector's local instance", () => {
    expect(loadPanelConfig({ PANEL_REPO_DIR: "/tmp/product-panel" }).instance).toBe("local");
  });

  test("reads the panel repo clone URL", () => {
    const cfg = loadPanelConfig({
      PANEL_REPO_DIR: "/data/panel",
      PANEL_REPO_URL: "https://gitlab.techtailors.net/slopkit/rig-analytics.git",
      PANEL_REPO_BRANCH: "main",
    });
    expect(cfg.repoRoot).toBe("/data/panel");
    expect(cfg.repoUrl).toBe("https://gitlab.techtailors.net/slopkit/rig-analytics.git");
    expect(cfg.repoBranch).toBe("main");
  });

  test("reads the published panel-ui origin", () => {
    const cfg = loadPanelConfig({
      PANEL_UI_ORIGIN: "https://gitlab.example/panel-ui/latest",
      PANEL_UI_TOKEN: "glpat-x",
    });
    expect(cfg.panelUiOrigin).toBe("https://gitlab.example/panel-ui/latest");
    expect(cfg.panelUiToken).toBe("glpat-x");
  });

  test("reads the token that guards /internal/ and defaults to failing closed", () => {
    expect(loadPanelConfig({ PANEL_INTERNAL_TOKEN: "secret-token" }).internalToken).toBe(
      "secret-token",
    );
    expect(loadPanelConfig({}).internalToken).toBe("");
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
