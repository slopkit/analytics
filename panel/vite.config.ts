import mdx from "@mdx-js/rollup";
import react from "@vitejs/plugin-react";
import { join } from "node:path";
import { defineConfig } from "vite";
import { hoistPageImports } from "./src/hoist_imports.ts";
import { mdxCompileOptions } from "./src/mdx_options.ts";
import { pageRoutes } from "./src/page_routes.ts";

export default defineConfig(() => {
  const repo = process.env.PANEL_REPO_DIR ?? join(process.cwd(), "../template");
  return {
    appType: "custom",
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
      pageRoutes(repo),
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
      ],
      exclude: ["echarts/charts", "echarts/components", "echarts/renderers"],
    },
  };
});
