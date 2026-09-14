import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

export class DuplicateQueryError extends Error {
  constructor(name: string, a: string, b: string) {
    super(`duplicate query name ${name}: ${a} and ${b}`);
    this.name = "DuplicateQueryError";
  }
}

export type NamedQuery = { name: string; sql: string; source: string };

export function discoverQueries(root: string): NamedQuery[] {
  const found = new Map<string, NamedQuery>();
  const qdir = join(root, "queries");
  try {
    for (const file of readdirSync(qdir)) {
      if (!file.endsWith(".sql")) continue;
      const name = file.slice(0, -4);
      if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) continue;
      const source = `queries/${file}`;
      if (found.has(name)) throw new DuplicateQueryError(name, found.get(name)!.source, source);
      found.set(name, { name, sql: readFileSync(join(qdir, file), "utf8"), source });
    }
  } catch (err) {
    if (err instanceof DuplicateQueryError) throw err;
  }
  const pdir = join(root, "pages");
  try {
    for (const file of readdirSync(pdir)) {
      if (!file.endsWith(".mdx") && !file.endsWith(".html")) continue;
      const text = readFileSync(join(pdir, file), "utf8");
      const re = /```sql\s+([A-Za-z_][A-Za-z0-9_]*)\n([\s\S]*?)```/g;
      let m: RegExpExecArray | null;
      while ((m = re.exec(text))) {
        const name = m[1]!;
        const source = `pages/${file}`;
        if (found.has(name)) throw new DuplicateQueryError(name, found.get(name)!.source, source);
        found.set(name, { name, sql: m[2]!, source });
      }
    }
  } catch (err) {
    if (err instanceof DuplicateQueryError) throw err;
  }
  return [...found.values()];
}
