import react from "@vitejs/plugin-react";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
import { writeImportMapPlugin } from "./src/ui_importmap_plugin.ts";

const panelRoot = dirname(fileURLToPath(import.meta.url));
const vendor = (name: string) => join(panelRoot, "src/ui/vendor", name);

export default defineConfig({
  appType: "custom",
  build: {
    outDir: "dist-ui",
    emptyOutDir: true,
    sourcemap: false,
    cssCodeSplit: false,
    rollupOptions: {
      input: {
        react: vendor("react.ts"),
        "jsx-runtime": vendor("jsx-runtime.ts"),
        "jsx-dev-runtime": vendor("jsx-dev-runtime.ts"),
        "react-dom": vendor("react-dom.ts"),
        "react-dom-client": vendor("react-dom-client.ts"),
        "mdx-react": vendor("mdx-react.ts"),
        "panel-ui": join(panelRoot, "src/ui/mount.tsx"),
      },
      preserveEntrySignatures: "exports-only",
      output: {
        format: "es",
        entryFileNames: "assets/[hash].js",
        chunkFileNames: "assets/[hash].js",
        assetFileNames: "assets/[hash][extname]",
      },
    },
  },
  plugins: [react(), writeImportMapPlugin()],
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
});
