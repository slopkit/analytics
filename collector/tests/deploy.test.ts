import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const deploy = readFileSync(join(import.meta.dir, "../../deploy.nix"), "utf8");

// Both variables are needed, and `narenas:2` most of all.
test("the hosted collector returns freed memory to the system", () => {
  expect(deploy).toMatch(/^\s*MALLOC_ARENA_MAX = "2";$/m);
  expect(deploy).toMatch(
    /^\s*DUCKDB_JE_MALLOC_CONF = "dirty_decay_ms:1000,muzzy_decay_ms:0,narenas:2";$/m,
  );
});

test("the hosted collector does not notify a panel that has no notify endpoint", () => {
  expect(deploy).not.toContain("COLLECTOR_PANEL_NOTIFY_URLS");
});
