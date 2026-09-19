import { expect, test } from "bun:test";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

test("authored SQL does not use collector.events or collector.metrics", () => {
  const roots = ["template/queries", "samples/demo/queries", "panel/queries"];
  for (const root of roots) {
    for (const file of readdirSync(root)) {
      if (!file.endsWith(".sql")) continue;
      const sql = readFileSync(join(root, file), "utf8");
      expect(sql, file).not.toMatch(/collector\.(events|metrics)/);
      expect(sql, file).not.toMatch(/\bUSE\b/i);
    }
  }
  const infer = readFileSync("panel/src/infer.ts", "utf8");
  const catalog = readFileSync("panel/src/catalog.ts", "utf8");
  expect(infer).not.toMatch(/collector\.(events|metrics)/);
  expect(catalog).not.toMatch(/collector\.(events|metrics)/);
});
