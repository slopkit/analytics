import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

test("echarts setup imports install modules, not package barrels", () => {
  const src = readFileSync(join(root, "src/ui/echarts.ts"), "utf8");
  expect(src).not.toMatch(/from ["']echarts\/charts["']/);
  expect(src).not.toMatch(/from ["']echarts\/components["']/);
  expect(src).not.toMatch(/from ["']echarts\/renderers["']/);
  expect(src).toContain("echarts/lib/chart/bar/install.js");
  expect(src).toContain("echarts/lib/chart/line/install.js");
  expect(src).toContain("echarts/lib/renderer/installSVGRenderer.js");
});
