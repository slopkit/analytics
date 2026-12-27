#!/usr/bin/env bun
import { join } from "node:path";
import { compileRats, RAT_COMPILE_IDS, type RatCompileId } from "../packages/rat/src/compile.ts";

const ROOT = join(import.meta.dir, "..");
const outDir = process.argv.includes("--out")
  ? process.argv[process.argv.indexOf("--out") + 1]!
  : join(ROOT, "dist");
const requested = process.argv.includes("--target")
  ? ([process.argv[process.argv.indexOf("--target") + 1]!] as RatCompileId[])
  : RAT_COMPILE_IDS;

const build = Bun.spawnSync(["bun", "run", "build:sdk"], {
  cwd: ROOT,
  stdout: "inherit",
  stderr: "inherit",
});
if (build.exitCode !== 0) {
  throw new Error(`build:sdk failed (${build.exitCode})`);
}

for (const path of compileRats(outDir, requested, ROOT)) {
  console.log(path);
}
