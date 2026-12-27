import { chmodSync, cpSync, existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import {
  type CollectorCompileId,
  COLLECTOR_COMPILE_IDS,
  collectorBindingDir,
  collectorRuntimeFiles,
} from "../../../collector/src/compile.ts";

export type RatCompileId = CollectorCompileId;

export const RAT_COMPILE_IDS: RatCompileId[] = COLLECTOR_COMPILE_IDS;

const BUN_TARGET: Record<RatCompileId, string> = {
  "linux-x64": "bun-linux-x64-baseline",
  "linux-arm64": "bun-linux-arm64",
  "darwin-arm64": "bun-darwin-arm64",
  "darwin-x64": "bun-darwin-x64-baseline",
};

export function ratArtifactName(id: RatCompileId): string {
  return `rat-${id}`;
}

export function ratRuntimeName(id: RatCompileId): string {
  return `${ratArtifactName(id)}.runtime`;
}

export function ratPanelArtifactName(id: RatCompileId): string {
  return `rat-panel-${id}`;
}

export function ratCompileArgv(
  id: RatCompileId,
  outDir: string,
  entry = "packages/rat/src/cli.ts",
): string[] {
  return [
    "bun",
    "build",
    "--compile",
    `--target=${BUN_TARGET[id]}`,
    `--outfile=${join(outDir, ratArtifactName(id))}`,
    entry,
  ];
}

export function packRatRuntime(
  id: RatCompileId,
  outDir: string,
  cwd = join(import.meta.dir, "../../.."),
  bindingDir = collectorBindingDir(id, cwd),
): string {
  const runtimeDir = join(outDir, ratRuntimeName(id));
  mkdirSync(runtimeDir, { recursive: true });
  for (const file of collectorRuntimeFiles(id)) {
    const src = join(bindingDir, file);
    if (!existsSync(src)) {
      throw new Error(`missing DuckDB runtime file ${src}`);
    }
    cpSync(src, join(runtimeDir, file));
  }
  cpSync(join(cwd, "template"), join(runtimeDir, "template"), { recursive: true });
  const sdk = join(cwd, "packages/web-analytics/dist/sdk.js");
  if (!existsSync(sdk)) {
    throw new Error(
      "missing packages/web-analytics/dist/sdk.js; build @slopkit/web-analytics",
    );
  }
  cpSync(sdk, join(runtimeDir, "sdk.js"));
  const archive = `${runtimeDir}.tar.gz`;
  const tar = Bun.spawnSync(["tar", "-czf", archive, "-C", runtimeDir, "."]);
  if (tar.exitCode !== 0) {
    throw new Error(`pack ${archive} failed:\n${tar.stderr}`);
  }
  return archive;
}

export function compileRatTarget(
  id: RatCompileId,
  outDir: string,
  cwd = join(import.meta.dir, "../../.."),
): string {
  mkdirSync(outDir, { recursive: true });
  const outfile = join(outDir, ratArtifactName(id));
  const result = Bun.spawnSync(ratCompileArgv(id, outDir), {
    cwd,
    stdout: "pipe",
    stderr: "pipe",
  });
  if (result.exitCode !== 0) {
    throw new Error(`compile ${id} failed:\n${result.stdout}${result.stderr}`);
  }
  chmodSync(outfile, 0o755);
  packRatRuntime(id, outDir, cwd);
  return outfile;
}

export function compileRats(
  outDir: string,
  ids: RatCompileId[] = RAT_COMPILE_IDS,
  cwd?: string,
): string[] {
  return ids.map((id) => compileRatTarget(id, outDir, cwd));
}
