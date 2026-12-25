export type CatalogField = { key: string; type: string };

export const FIELD_NAME_PATTERN = /^[A-Za-z][A-Za-z0-9_]*(\.[A-Za-z0-9_]+)*$/;

export const CATALOG_FIELD_TYPES = [
  "VARCHAR",
  "BIGINT",
  "DOUBLE",
  "BOOLEAN",
  "TIMESTAMP",
  "DATE",
  "VARCHAR[]",
] as const;

const allowedFieldTypes = new Set<string>(CATALOG_FIELD_TYPES);

export class InvalidCatalogFieldError extends Error {
  constructor() {
    super("invalid catalog field");
    this.name = "InvalidCatalogFieldError";
  }
}

function unquoteStructName(raw: string): string {
  if (raw.length >= 2 && raw.startsWith('"') && raw.endsWith('"')) {
    return raw.slice(1, -1).replace(/""/g, '"');
  }
  return raw;
}

export function validateFieldName(name: string): string {
  if (!FIELD_NAME_PATTERN.test(name)) throw new InvalidCatalogFieldError();
  return name;
}

export function validateFieldType(raw: string): string {
  if (!allowedFieldTypes.has(raw)) throw new InvalidCatalogFieldError();
  return CATALOG_FIELD_TYPES.find((type) => type === raw)!;
}

function quoteIdentifier(name: string): string {
  return `"${validateFieldName(name).replace(/"/g, '""')}"`;
}

function splitFieldPart(part: string): { name: string; type: string } {
  if (part.startsWith('"')) {
    let i = 1;
    while (i < part.length) {
      if (part[i] === '"') {
        if (part[i + 1] === '"') {
          i += 2;
          continue;
        }
        break;
      }
      i++;
    }
    if (i >= part.length) return { name: part, type: "VARCHAR" };
    const name = part.slice(0, i + 1);
    const rest = part.slice(i + 1).trim();
    return { name, type: rest || "VARCHAR" };
  }
  const sp = part.search(/\s+/);
  if (sp < 0) return { name: part, type: "VARCHAR" };
  return { name: part.slice(0, sp), type: part.slice(sp).trim() };
}

export function parseStructFields(body: string): CatalogField[] {
  const cleaned = body
    .split("\n")
    .filter((line) => !line.trim().startsWith("--"))
    .join("\n")
    .trim();
  const match = cleaned.match(/^STRUCT\s*\((.*)\)\s*$/is);
  if (!match) return [];
  const inner = match[1] ?? "";
  const parts: string[] = [];
  let depth = 0;
  let quoted = false;
  let start = 0;
  for (let i = 0; i < inner.length; i++) {
    const c = inner[i];
    if (c === '"') {
      if (quoted && inner[i + 1] === '"') {
        i++;
        continue;
      }
      quoted = !quoted;
    } else if (!quoted) {
      if (c === "(") depth++;
      else if (c === ")") depth--;
      else if (c === "," && depth === 0) {
        parts.push(inner.slice(start, i));
        start = i + 1;
      }
    }
  }
  parts.push(inner.slice(start));
  return parts
    .map((part) => part.trim())
    .filter(Boolean)
    .map((part) => {
      const split = splitFieldPart(part);
      return { key: unquoteStructName(split.name), type: split.type };
    });
}

export function validateStructFields(fields: CatalogField[]): CatalogField[] {
  if (fields.length === 0) throw new InvalidCatalogFieldError();
  return fields.map((field) => ({
    key: validateFieldName(field.key),
    type: validateFieldType(field.type),
  }));
}

export function buildStructBody(keys: Record<string, string>): string {
  const fields = validateStructFields(
    Object.entries(keys).map(([rawKey, type]) => ({
      key: validateFieldName(unquoteStructName(rawKey)),
      type,
    })),
  );
  return `STRUCT(\n${fields
    .map((field) => `  ${quoteIdentifier(field.key)} ${field.type}`)
    .join(",\n")}\n)`;
}

export function safeStructSql(body: string): string {
  const fields = validateStructFields(parseStructFields(body));
  return `STRUCT(${fields
    .map((field) => `${quoteIdentifier(field.key)} ${field.type}`)
    .join(", ")})`;
}
