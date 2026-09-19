import { existsSync } from "node:fs";
import { dirname, join } from "node:path";

export function productRoot(from = import.meta.dir): string {
  let dir = from;
  for (let i = 0; i < 10; i++) {
    if (
      existsSync(join(dir, "collector/src/main.ts")) &&
      existsSync(join(dir, "template"))
    ) {
      return dir;
    }
    const parent = dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  throw new Error("rat: cannot find the analytics product root");
}

export function templateRoot(from = import.meta.dir): string {
  const runtime = process.env.RAT_RUNTIME;
  if (runtime && existsSync(join(runtime, "template"))) {
    return join(runtime, "template");
  }
  const sibling = `${process.execPath}.runtime`;
  if (existsSync(join(sibling, "template"))) {
    return join(sibling, "template");
  }
  return join(productRoot(from), "template");
}
