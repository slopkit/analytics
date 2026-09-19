import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";

function productSdkJs(from = import.meta.dir): string {
  let dir = from;
  for (let i = 0; i < 10; i++) {
    const sdk = join(dir, "packages/web-analytics/dist/sdk.js");
    if (existsSync(sdk)) return sdk;
    const parent = dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  throw new Error("collector: cannot find packages/web-analytics/dist/sdk.js");
}

export function readSdkJs(): string {
  const runtime = process.env.RAT_RUNTIME;
  const candidates = [
    runtime ? join(runtime, "sdk.js") : undefined,
    join(`${process.execPath}.runtime`, "sdk.js"),
  ];
  for (const candidate of candidates) {
    if (candidate && existsSync(candidate)) {
      return readFileSync(candidate, "utf8");
    }
  }
  return readFileSync(productSdkJs(), "utf8");
}
