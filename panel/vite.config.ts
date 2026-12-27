import mdx from "@mdx-js/rollup";
import react from "@vitejs/plugin-react";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
import { hoistPageImports } from "./src/hoist_imports.ts";
import { mdxCompileOptions } from "./src/mdx_options.ts";
import { pageRoutes } from "./src/page_routes.ts";

const panelRoot = dirname(fileURLToPath(import.meta.url));

export default defineConfig(() => {
  const repo = process.env.PANEL_REPO_DIR ?? join(panelRoot, "../template");
  const systemDir = join(panelRoot, "system-pages");
  return {
    appType: "custom" as const,
    build: {
      outDir: "dist",
      emptyOutDir: true,
      sourcemap: false,
      rollupOptions: {
        output: {
          chunkFileNames: "assets/[hash].js",
          entryFileNames: "assets/[hash].js",
          assetFileNames: "assets/[hash][extname]",
        },
      },
    },
    plugins: [
      {
        enforce: "pre",
        ...mdx(mdxCompileOptions),
      },
      react(),
      pageRoutes(repo, systemDir),
      hoistPageImports(),
      {
        name: "same-origin-modules",
        transformIndexHtml(html: string) {
          return html.replaceAll(" crossorigin", "");
        },
      },
    ],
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
        "@pierre/trees/react",
      ],
      exclude: ["echarts/charts", "echarts/components", "echarts/renderers"],
    },
  };
});
