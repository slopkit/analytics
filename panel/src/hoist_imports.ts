export function hoistImports(code: string): string {
  const imports: string[] = [];
  const rest = code.replace(/\bimport\s+(?![\s\n]*\()[^;]+;/g, (stmt) => {
    imports.push(stmt.trim());
    return "";
  });
  if (imports.length === 0) return code;
  return `${imports.join("\n")}\n${rest.replace(/^\s*\n+/, "").replace(/\n{2,}/g, "\n")}`;
}

export function hoistPageImports() {
  return {
    name: "hoist-page-imports",
    enforce: "post" as const,
    transform(code: string, id: string) {
      if (!id.includes("virtual:page/") && !id.endsWith(".mdx")) return;
      return { code: hoistImports(code), map: null };
    },
  };
}
