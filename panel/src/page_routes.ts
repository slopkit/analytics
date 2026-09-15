import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

export function pageRoutes(repo: string) {
  return {
    name: "panel-pages",
    resolveId(id: string) {
      if (id === "virtual:pages") return id;
      if (id.startsWith("virtual:page/") && id.endsWith(".mdx")) return id;
    },
    load(id: string) {
      if (id === "virtual:pages") {
        const dir = join(repo, "pages");
        const files = readdirSync(dir).filter((f) => f.endsWith(".mdx"));
        const entries = files.map((file) => {
          const stem = file.slice(0, -4);
          const route = stem === "infer" ? "/" : `/${stem}`;
          return `  ${JSON.stringify(route)}: () => import(${JSON.stringify(`virtual:page/${file}`)})`;
        });
        return `export const pages = {\n${entries.join(",\n")}\n};\n`;
      }
      if (id.startsWith("virtual:page/") && id.endsWith(".mdx")) {
        return readFileSync(join(repo, "pages", id.slice("virtual:page/".length)), "utf8");
      }
    },
  };
}
