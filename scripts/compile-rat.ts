#!/usr/bin/env bun
import { join } from "node:path";
import { compileRats, RAT_COMPILE_IDS, type RatCompileId } from "../packages/rat/src/compile";

const ROOT = join(import.meta.dir, "..");
const outDir = process.argv.includes("--out")
  ? process.argv[process.argv.indexOf("--out") + 1]!
  : join(ROOT, "dist");
const requested = process.argv.includes("--target")
  ? ([process.argv[process.argv.indexOf("--target") + 1]!] as RatCompileId[])
  : RAT_COMPILE_IDS;

const build = Bun.spawnSync(
  ["bun", "run", "--filter", "@slopkit/web-analytics", "build"],
  { cwd: ROOT },
);
if (build.exitCode !== 0) throw new Error(String(build.stderr));

for (const path of compileRats(outDir, requested, ROOT)) {
  console.log(path);
}
