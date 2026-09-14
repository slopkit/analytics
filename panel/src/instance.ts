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
