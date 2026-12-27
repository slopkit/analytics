import mdx from "@mdx-js/rollup";
import react from "@vitejs/plugin-react";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
import { hoistPageImports } from "./src/hoist_imports.ts";
import { mdxCompileOptions } from "./src/mdx_options.ts";
import { pageRoutes } from "./src/page_routes.ts";

const panelRoot = dirname(fileURLToPath(import.meta.url));

const externals = [
  "react",
  "react/jsx-runtime",
  "react/jsx-dev-runtime",
  "react-dom",
  "react-dom/client",
  "@mdx-js/react",
];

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
        input: { pages: join(panelRoot, "src/ui/pages-entry.ts") },
        preserveEntrySignatures: "exports-only" as const,
        external: externals,
        output: {
          format: "es" as const,
          entryFileNames: (chunk) => (chunk.name === "pages" ? "pages.js" : "assets/[hash].js"),
          chunkFileNames: "assets/[hash].js",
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
    ],
    resolve: {
      dedupe: ["react", "react-dom", "react/jsx-runtime"],
    },
  };
});
