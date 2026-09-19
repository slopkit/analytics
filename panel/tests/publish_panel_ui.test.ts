import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

test("CI publishes the panel-ui generic package after the image", () => {
  const ci = readFileSync(join(import.meta.dir, "../../.gitlab-ci.yml"), "utf8");
  expect(ci).toContain("publish-panel-ui.sh");
  const script = readFileSync(join(import.meta.dir, "../../deploy/publish-panel-ui.sh"), "utf8");
  expect(script).toContain("packages/generic/panel-ui");
  expect(script).toContain("importmap.json");
  expect(script).toContain("upload_tree latest");
});
