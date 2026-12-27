import { expect, test } from "bun:test";
import { hrefFromTreePath, treePathFromReportRoute } from "../src/ui/tree_theme.ts";

test("tree files keep the mdx suffix so report icons resolve", () => {
  expect(hrefFromTreePath("kpis.mdx")).toBe("/p/kpis");
  expect(hrefFromTreePath("lalala/report.mdx")).toBe("/p/lalala/report");
  expect(hrefFromTreePath("lalala")).toBe("/p/lalala");
});

test("the current report route maps back onto the tree file", () => {
  const files = ["kpis.mdx", "lalala/report.mdx"];
  expect(treePathFromReportRoute("/p/kpis", files)).toBe("kpis.mdx");
  expect(treePathFromReportRoute("/p/lalala/report", files)).toBe("lalala/report.mdx");
  expect(treePathFromReportRoute("/p/lalala", files)).toBe("lalala");
  expect(treePathFromReportRoute("/p", files)).toBeUndefined();
});
