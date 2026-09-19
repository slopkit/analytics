#!/usr/bin/env bun
import { join } from "node:path";
import { COLLECTOR_COMPILE_IDS, compileCollectors } from "../collector/src/compile";

const ROOT = join(import.meta.dir, "..");
const outDir = process.argv.includes("--out")
  ? process.argv[process.argv.indexOf("--out") + 1]!
  : join(ROOT, "dist");

const build = Bun.spawnSync(["bun", "run", "build"], {
  cwd: join(ROOT, "packages/web-analytics"),
  stdout: "inherit",
  stderr: "inherit",
});
if (build.exitCode !== 0) {
  throw new Error(`@slopkit/web-analytics build failed (${build.exitCode})`);
}

for (const path of compileCollectors(outDir, COLLECTOR_COMPILE_IDS, ROOT)) {
  console.log(path);
}
