const STATIC_IMPORT =
  /\bimport(?:\s+type)?\s*(?:["'][^"']+["']|(?:\*\s+as\s+[\w$]+|[\w$]+(?:\s*,\s*\{[^}]*\})?|\{[^}]*\})\s+from\s+["'][^"']+["'])\s*;/g;

export function hoistImports(code: string): string {
  const imports: string[] = [];
  const rest = code.replace(STATIC_IMPORT, (stmt) => {
    imports.push(stmt.trim());
    return "";
  });
  if (imports.length === 0) return code;
  return `${imports.join("\n")}\n${rest.replace(/^\s*\n+/, "").replace(/\n{2,}/g, "\n")}`;
}

export function shouldHoistModule(id: string): boolean {
  return id.includes("virtual:page/") || id.endsWith(".mdx");
}

export function hoistPageImports() {
  return {
    name: "hoist-page-imports",
    enforce: "post" as const,
    transform(code: string, id: string) {
      if (!shouldHoistModule(id)) return;
      return { code: hoistImports(code), map: null };
    },
  };
}
