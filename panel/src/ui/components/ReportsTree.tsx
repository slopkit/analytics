import { FileTree, useFileTree } from "@pierre/trees/react";
import { useEffect, useRef } from "react";
import { ancestorDirs } from "../../page_map.ts";
import { collapseDeepest } from "../../tree_fit.ts";
import { useNavigate } from "../nav.ts";
import { usePages } from "../page_loaders.ts";
import { hrefFromTreePath, reportTreeIcons, reportTreeStyle, treePathFromReportRoute } from "../tree_theme.ts";

export function ReportsTree({ path, locate }: { path: string; locate: number }) {
  const go = useNavigate();
  const goRef = useRef(go);
  goRef.current = go;
  const files = usePages().manifest.reports.map((r) => r.file);
  const current = treePathFromReportRoute(path, files);
  const { model } = useFileTree({
    paths: files,
    initialExpansion: "open",
    search: true,
    dragAndDrop: false,
    renaming: false,
    density: "compact",
    icons: reportTreeIcons,
    onSelectionChange: (selected) => {
      const next = selected[0];
      if (!next) return;
      const href = hrefFromTreePath(next);
      if (href !== window.location.pathname) goRef.current(href);
    },
  });
  const boxRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    const rowH = Number.parseFloat(getComputedStyle(el).getPropertyValue("--trees-item-height")) || 28;
    const maxVisible = Math.max(4, Math.floor(el.clientHeight / rowH));
    const keep = current ? ancestorDirs(current) : [];
    const allDirs = new Set<string>();
    for (const file of files) for (const dir of ancestorDirs(file)) allDirs.add(dir);
    const fitted = collapseDeepest(files, allDirs, { keep, maxVisible });
    for (const dir of allDirs) {
      const item = model.getItem(dir);
      if (!item || !item.isDirectory()) continue;
      // isDirectory() does not narrow the union by itself.
      const directory = item as Extract<typeof item, { isDirectory(): true }>;
      if (fitted.has(dir)) directory.expand();
      else directory.collapse();
    }
    if (current) {
      model.getItem(current)?.select();
      model.scrollToPath(current, { offset: "center", focus: true });
    }
  }, [model, current, locate, files]);

  if (!files.length) return <p className="mute tree-empty">No reports</p>;
  return (
    <div className="report-tree" ref={boxRef}>
      <FileTree model={model} className="report-tree-host" style={reportTreeStyle} />
    </div>
  );
}
