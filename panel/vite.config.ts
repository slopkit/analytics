import mdx from "@mdx-js/rollup";
import react from "@vitejs/plugin-react";
import { join } from "node:path";
import { defineConfig } from "vite";
import { hoistPageImports } from "./src/hoist_imports.ts";
import { pageRoutes } from "./src/page_routes.ts";

export default defineConfig(() => {
  const repo = process.env.PANEL_REPO ?? join(process.cwd(), "../template");
  return {
    plugins: [
      {
        enforce: "pre",
        ...mdx({
          jsxImportSource: "react",
          providerImportSource: "@mdx-js/react",
          development: false,
        }),
      },
      react(),
      pageRoutes(repo),
      hoistPageImports(),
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
