import mdx from "@mdx-js/rollup";
import react from "@vitejs/plugin-react";
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { defineConfig } from "vite";

function pageRoutes(repo: string) {
  return {
    name: "panel-pages",
    resolveId(id: string) {
      if (id === "virtual:pages") return id;
    },
    load(id: string) {
      if (id !== "virtual:pages") return;
      const dir = join(repo, "pages");
      const files = readdirSync(dir).filter((f) => f.endsWith(".mdx"));
      const entries = files.map((file) => {
        const stem = file.slice(0, -4);
        const route = stem === "infer" ? "/" : `/${stem}`;
        const abs = join(dir, file).replaceAll("\\", "/");
        return `  ${JSON.stringify(route)}: () => import(${JSON.stringify(abs)})`;
      });
      return `export const pages = {\n${entries.join(",\n")}\n};\n`;
    },
  };
}

export default defineConfig(() => {
  const repo = process.env.PANEL_REPO ?? join(process.cwd(), "../template");
  return {
    plugins: [
      {
        enforce: "pre",
        ...mdx({ jsxImportSource: "react", providerImportSource: "@mdx-js/react" }),
      },
      react(),
      pageRoutes(repo),
    ],
    appType: "custom",
    resolve: {
      dedupe: ["react", "react-dom", "react/jsx-runtime"],
    },
    optimizeDeps: {
      include: [
        "react",
        "react-dom",
        "react/jsx-runtime",
        "react/jsx-dev-runtime",
        "echarts/core",
        "echarts-for-react/esm/core",
      ],
      exclude: ["echarts/charts", "echarts/components", "echarts/renderers"],
    },
  };
});
