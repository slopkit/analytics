export const INSTANCE_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;
export const RESERVED_INSTANCES = new Set([
  "main",
  "cache",
  "information_schema",
  "pg_catalog",
]);

export function assertInstanceName(name: string): string {
  if (!INSTANCE_NAME.test(name) || RESERVED_INSTANCES.has(name)) {
    throw new Error(`invalid instance ${name}`);
  }
  return name;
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
