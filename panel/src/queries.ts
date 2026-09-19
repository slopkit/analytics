import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { walkMdx } from "./page_scan.ts";

export class DuplicateQueryError extends Error {
  constructor(name: string, a: string, b: string) {
    super(`duplicate query name ${name}: ${a} and ${b}`);
    this.name = "DuplicateQueryError";
  }
}

export type NamedQuery = { name: string; sql: string; source: string };

export type QuerySource = {
  root: string;
  queriesDir?: string;
  pagesDir?: string;
};

function put(found: Map<string, NamedQuery>, query: NamedQuery) {
  const prev = found.get(query.name);
  if (prev) throw new DuplicateQueryError(query.name, prev.source, query.source);
  found.set(query.name, query);
}

function loadSource(source: QuerySource): Map<string, NamedQuery> {
  const found = new Map<string, NamedQuery>();
  const queriesDir = join(source.root, source.queriesDir ?? "queries");
  if (existsSync(queriesDir)) {
    for (const file of readdirSync(queriesDir)) {
      if (!file.endsWith(".sql")) continue;
      const name = file.slice(0, -4);
      if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) continue;
      put(found, { name, sql: readFileSync(join(queriesDir, file), "utf8"), source: `queries/${file}` });
    }
  }
  const pagesRel = source.pagesDir ?? "pages";
  const pagesDir = join(source.root, pagesRel);
  if (existsSync(pagesDir)) {
    for (const file of walkMdx(pagesDir)) {
      const text = readFileSync(join(pagesDir, file), "utf8");
      const re = /```sql\s+([A-Za-z_][A-Za-z0-9_]*)\n([\s\S]*?)```/g;
      let m: RegExpExecArray | null;
      while ((m = re.exec(text))) {
        put(found, { name: m[1]!, sql: m[2]!, source: `${pagesRel}/${file}` });
      }
    }
  }
  return found;
}

export function discoverQueries(sources: string | QuerySource[]): NamedQuery[] {
  const list: QuerySource[] = typeof sources === "string" ? [{ root: sources }] : sources;
  const found = new Map<string, NamedQuery>();
  for (const source of list) {
    for (const query of loadSource(source).values()) {
      if (!found.has(query.name)) found.set(query.name, query);
    }
  }
  return [...found.values()];
}
