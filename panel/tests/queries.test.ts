import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { discoverQueries } from "../src/queries";

test("earlier sources win on a name clash and pages are walked recursively", () => {
  const panel = mkdtempSync(join(tmpdir(), "q-panel-"));
  const repo = mkdtempSync(join(tmpdir(), "q-repo-"));
  mkdirSync(join(panel, "queries"));
  mkdirSync(join(repo, "queries"));
  mkdirSync(join(repo, "pages", "nested"), { recursive: true });
  writeFileSync(join(panel, "queries", "events_daily.sql"), "SELECT 1 AS panel\n");
  writeFileSync(join(repo, "queries", "events_daily.sql"), "SELECT 2 AS repo\n");
  writeFileSync(join(repo, "queries", "agent_usage.sql"), "SELECT 3 AS agent\n");
  writeFileSync(
    join(repo, "pages", "nested", "kpis.mdx"),
    "```sql product_kpi\nSELECT 4 AS kpi\n```\n",
  );
  const found = discoverQueries([
    { root: panel, pagesDir: "system-pages" },
    { root: repo },
  ]);
  const byName = Object.fromEntries(found.map((q) => [q.name, q]));
  expect(byName.events_daily.sql).toContain("panel");
  expect(byName.events_daily.source).toBe("queries/events_daily.sql");
  expect(byName.agent_usage.sql).toContain("agent");
  expect(byName.product_kpi.sql).toContain("kpi");
  expect(byName.product_kpi.source).toBe("pages/nested/kpis.mdx");
});
