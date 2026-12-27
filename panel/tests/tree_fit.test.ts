import { expect, test } from "bun:test";
import { collapseDeepest, visibleRowCount } from "../src/tree_fit.ts";

const files = ["kpis", "lalala/report", "lalala/nested/deep"];

test("counts rows for a fully expanded tree", () => {
  expect(visibleRowCount(files, new Set(["lalala", "lalala/nested"]))).toBe(5);
});

test("collapses deepest folders first and keeps ancestors of the current file", () => {
  const expanded = new Set(["lalala", "lalala/nested"]);
  const next = collapseDeepest(files, expanded, { keep: ["lalala"], maxVisible: 3 });
  expect(next.has("lalala/nested")).toBe(false);
  expect(next.has("lalala")).toBe(true);
  expect(visibleRowCount(files, next)).toBe(4);
});
