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
