#!/usr/bin/env bun
import { join } from "node:path";
import { COLLECTOR_COMPILE_IDS, compileCollectors } from "../collector/src/compile.ts";

const ROOT = join(import.meta.dir, "..");
const outDir = process.argv.includes("--out")
  ? process.argv[process.argv.indexOf("--out") + 1]!
  : join(ROOT, "dist");

const build = Bun.spawnSync(["bun", "run", "build:sdk"], {
  cwd: ROOT,
  stdout: "inherit",
  stderr: "inherit",
});
if (build.exitCode !== 0) {
  throw new Error(`build:sdk failed (${build.exitCode})`);
}

for (const path of compileCollectors(outDir, COLLECTOR_COMPILE_IDS, ROOT)) {
  console.log(path);
}
