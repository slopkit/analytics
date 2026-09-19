function dirsOf(files: string[]): string[] {
  const dirs = new Set<string>();
  for (const file of files) {
    const parts = file.split("/");
    for (let i = 1; i < parts.length; i++) dirs.add(parts.slice(0, i).join("/"));
  }
  return [...dirs];
}

function parentOf(path: string): string | undefined {
  const i = path.lastIndexOf("/");
  return i < 0 ? undefined : path.slice(0, i);
}

function isVisible(path: string, expanded: Set<string>): boolean {
  let parent = parentOf(path);
  while (parent) {
    if (!expanded.has(parent)) return false;
    parent = parentOf(parent);
  }
  return true;
}

export function visibleRowCount(files: string[], expanded: Set<string>): number {
  const dirs = dirsOf(files);
  let n = 0;
  for (const dir of dirs) if (isVisible(dir, expanded)) n++;
  for (const file of files) if (isVisible(file, expanded)) n++;
  return n;
}

export function collapseDeepest(
  files: string[],
  expanded: Set<string>,
  opts: { keep: string[]; maxVisible: number },
): Set<string> {
  const next = new Set(expanded);
  const keep = new Set(opts.keep);
  const depth = (path: string) => path.split("/").length;
  while (visibleRowCount(files, next) > opts.maxVisible) {
    const candidates = [...next].filter((dir) => !keep.has(dir)).sort((a, b) => depth(b) - depth(a) || b.localeCompare(a));
    const victim = candidates[0];
    if (!victim) break;
    next.delete(victim);
  }
  return next;
}
