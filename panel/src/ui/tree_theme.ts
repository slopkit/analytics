import type { CSSProperties } from "react";
import type { FileTreeIcons } from "@pierre/trees";

export const reportTreeIcons: FileTreeIcons = {
  set: "minimal",
  colored: true,
};

export const reportTreeStyle: CSSProperties & Record<`--${string}`, string> = {
  height: "100%",
  "--trees-bg-override": "transparent",
  "--trees-fg-override": "var(--ink)",
  "--trees-fg-muted-override": "var(--mute)",
  "--trees-accent-override": "var(--field)",
  "--trees-border-color-override": "var(--line)",
  "--trees-selected-bg-override": "var(--field)",
  "--trees-selected-fg-override": "var(--on-field)",
  "--trees-bg-muted-override": "var(--chip)",
  "--trees-input-bg-override": "var(--card)",
  "--trees-search-bg-override": "var(--card)",
  "--trees-search-fg-override": "var(--ink)",
  "--trees-font-family-override": "inherit",
  "--trees-font-size-override": "0.92rem",
  "--trees-border-radius-override": "10px",
  "--trees-file-icon-color": "var(--field)",
  "--trees-padding-inline-override": "0.85rem",
  "--trees-focus-ring-color-override": "var(--field)",
};

export function hrefFromTreePath(path: string): string {
  return `/p/${path.replace(/\.mdx$/, "")}`;
}

export function treePathFromReportRoute(route: string, files: string[]): string | undefined {
  if (route === "/p" || !route.startsWith("/p/")) return;
  const stem = route.slice("/p/".length);
  const file = `${stem}.mdx`;
  if (files.includes(file)) return file;
  if (files.some((f) => f === stem || f.startsWith(`${stem}/`))) return stem;
  return file;
}
