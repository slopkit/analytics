import { compile } from "@mdx-js/mdx";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parseFrontmatter } from "./frontmatter.ts";
import { mdxCompileOptions } from "./mdx_options.ts";
import { buildPageManifest } from "./page_scan.ts";

function virtualPageFile(id: string): string | undefined {
  if (!id.startsWith("virtual:page/") || !id.endsWith(".mdx.js")) return;
  return id.slice("virtual:page/".length, -3);
}

export function pageRoutes(repo: string, systemDir: string) {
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
        const manifest = buildPageManifest(repo, systemDir);
        const loaders = Object.entries(manifest.pages).map(([route, page]) => {
          return `  ${JSON.stringify(route)}: () => import(${JSON.stringify(`virtual:page/${page.id}.js`)})`;
        });
        return `export const pages = {\n${loaders.join(",\n")}\n};\nexport const manifest = ${JSON.stringify(manifest)};\n`;
      }
      const file = virtualPageFile(id);
      if (!file) return;
      const abs = file.startsWith("system/")
        ? join(systemDir, file.slice("system/".length))
        : file.startsWith("report/")
          ? join(repo, "pages", file.slice("report/".length))
          : undefined;
      if (!abs || !existsSync(abs)) return;
      return parseFrontmatter(readFileSync(abs, "utf8")).body;
    },
    async transform(code: string, id: string) {
      if (!virtualPageFile(id)) return;
      return { code: String(await compile(code, mdxCompileOptions)), map: null };
    },
  };
}
