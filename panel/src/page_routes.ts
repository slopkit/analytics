import { compile } from "@mdx-js/mdx";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { mdxCompileOptions } from "./mdx_options.ts";

function virtualPageFile(id: string): string | undefined {
  if (!id.startsWith("virtual:page/") || !id.endsWith(".mdx.js")) return;
  return id.slice("virtual:page/".length, -3);
}

export function pageRoutes(repo: string) {
  return {
    name: "panel-pages",
    enforce: "pre" as const,
    resolveId(id: string) {
      if (id === "virtual:pages") return id;
      if (id.startsWith("virtual:page/") && id.endsWith(".mdx.js")) return id;
      if (id.startsWith("virtual:page/") && id.endsWith(".mdx")) return `${id}.js`;
    },
    load(id: string) {
      if (id === "virtual:pages") {
        const dir = join(repo, "pages");
        const files = readdirSync(dir).filter((f) => f.endsWith(".mdx"));
        const entries = files.map((file) => {
          const stem = file.slice(0, -4);
          const route = stem === "infer" ? "/" : `/${stem}`;
          return `  ${JSON.stringify(route)}: () => import(${JSON.stringify(`virtual:page/${file}.js`)})`;
        });
        return `export const pages = {\n${entries.join(",\n")}\n};\n`;
      }
      const file = virtualPageFile(id);
      if (file) return readFileSync(join(repo, "pages", file), "utf8");
    },
    async transform(code: string, id: string) {
      if (!virtualPageFile(id)) return;
      return { code: String(await compile(code, mdxCompileOptions)), map: null };
    },
  };
}
