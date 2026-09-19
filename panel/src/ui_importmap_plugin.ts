import { writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Plugin } from "vite";
import { buildImportMap } from "./importmap.ts";

export function writeImportMapPlugin(): Plugin {
  return {
    name: "write-importmap",
    writeBundle(output, bundle) {
      const dir = output.dir;
      if (!dir) return;
      const entries: Record<string, string> = {};
      const css: string[] = [];
      const files: string[] = ["importmap.json", "files.json"];
      for (const [file, item] of Object.entries(bundle)) {
        files.push(file);
        if (item.type === "chunk" && item.isEntry && item.name) {
          entries[item.name] = file;
        }
        if (file.endsWith(".css")) css.push(file);
      }
      writeFileSync(join(dir, "importmap.json"), `${JSON.stringify(buildImportMap(entries, css), null, 2)}\n`);
      writeFileSync(join(dir, "files.json"), `${JSON.stringify(files, null, 2)}\n`);
    },
  };
}
