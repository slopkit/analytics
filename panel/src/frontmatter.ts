export type Frontmatter = { title?: string; body: string };

export function parseFrontmatter(source: string): Frontmatter {
  const m = source.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?/);
  if (!m) return { title: undefined, body: source };
  let title: string | undefined;
  for (const line of m[1].split(/\r?\n/)) {
    const kv = line.match(/^title:\s*(.*)$/);
    if (kv) title = kv[1].trim();
  }
  return { title, body: source.slice(m[0].length).replace(/^\r?\n/, "") };
}
