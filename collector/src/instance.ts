export const INSTANCE_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;
export const RESERVED_INSTANCES = new Set([
  "main",
  "cache",
  "_src",
  "temp",
  "system",
  "memory",
  "information_schema",
  "pg_catalog",
]);

export function assertInstanceName(name: string): string {
  const normalized = name.toLowerCase();
  if (!INSTANCE_NAME.test(name) || RESERVED_INSTANCES.has(normalized)) {
    throw new Error(`invalid instance ${name}`);
  }
  return normalized;
}

export function parseInstanceMap(raw: string | undefined): Map<string, string> {
  const out = new Map<string, string>();
  if (!raw?.trim()) return out;
  const seenValues = new Set<string>();
  for (const part of raw.split(",")) {
    const idx = part.indexOf(":");
    if (idx <= 0) throw new Error(`invalid instance map entry ${part}`);
    const instance = assertInstanceName(part.slice(0, idx).trim());
    const value = part.slice(idx + 1);
    if (!value) throw new Error(`empty value for ${instance}`);
    if (out.has(instance) || seenValues.has(value)) {
      throw new Error(`duplicate instance map entry`);
    }
    out.set(instance, value);
    seenValues.add(value);
  }
  return out;
}

export function invertMap(forward: Map<string, string>): Map<string, string> {
  const out = new Map<string, string>();
  for (const [k, v] of forward) out.set(v, k);
  return out;
}

export function resolveInstance(
  authorization: string | null,
  instanceByKey: Map<string, string>,
  defaultInstance: string,
): { ok: true; instance: string } | { ok: false } {
  if (instanceByKey.size === 0) return { ok: true, instance: defaultInstance };
  if (!authorization?.startsWith("Basic ")) return { ok: false };
  const decoded = Buffer.from(authorization.slice(6), "base64").toString("utf8");
  const key = decoded.endsWith(":") ? decoded.slice(0, -1) : decoded.split(":")[0];
  const instance = instanceByKey.get(key);
  return instance ? { ok: true, instance } : { ok: false };
}

export function stripQuackSqlComments(sql: string): string {
  return sql
    .replace(/--[^\r\n]*(?:\r\n|\r|\n|$)/g, "\n")
    .replace(/\/\*[\s\S]*?\*\//g, " ");
}

export function allowQuackSql(
  sql: string,
  instance: string,
  knownInstances: string[],
): boolean {
  const stripped = stripQuackSqlComments(sql).trim();
  if (
    !/^(SELECT|FROM|WITH|VALUES|DESCRIBE|SUMMARIZE|EXPLAIN)\b/i.test(stripped) ||
    stripped.includes(";")
  ) {
    return false;
  }
  if (
    /\b(INSERT|UPDATE|DELETE|MERGE|COPY|CREATE|DROP|ALTER|CALL|ATTACH|DETACH|PRAGMA|INSTALL|LOAD|USE|SET|RESET|EXPORT|IMPORT)\b/i.test(
      stripped,
    )
  ) {
    return false;
  }
  if (
    /\b(?:read_(?:blob|text|csv(?:_auto)?|json(?:_auto)?|ndjson(?:_auto)?|parquet)|(?:csv|json|parquet|delta|iceberg|sqlite|postgres)_scan|glob)\s*\(/i.test(
      stripped,
    )
  ) {
    return false;
  }
  const normalizedInstance = instance.toLowerCase();
  if (normalizedInstance === "root") return true;
  const known = new Set(knownInstances.map((name) => name.toLowerCase()));
  const qualifiers =
    /(?:"([A-Za-z_][A-Za-z0-9_]*)"|([A-Za-z_][A-Za-z0-9_]*))\s*\.\s*(?:"([A-Za-z_][A-Za-z0-9_]*)"|([A-Za-z_][A-Za-z0-9_]*))/g;
  for (const match of stripped.matchAll(qualifiers)) {
    const schema = (match[1] ?? match[2]).toLowerCase();
    if (schema === "main" || (schema !== normalizedInstance && known.has(schema))) {
      return false;
    }
  }
  return true;
}
