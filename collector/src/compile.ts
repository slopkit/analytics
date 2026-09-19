import { chmodSync, cpSync, existsSync, mkdirSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";

export type CollectorCompileId =
  | "linux-x64"
  | "linux-arm64"
  | "darwin-arm64"
  | "darwin-x64";

export const COLLECTOR_COMPILE_IDS: CollectorCompileId[] = [
  "linux-x64",
  "linux-arm64",
  "darwin-arm64",
  "darwin-x64",
];

const BUN_TARGET: Record<CollectorCompileId, string> = {
  "linux-x64": "bun-linux-x64-baseline",
  "linux-arm64": "bun-linux-arm64",
  "darwin-arm64": "bun-darwin-arm64",
  "darwin-x64": "bun-darwin-x64-baseline",
};

const RUNTIME_FILES: Record<CollectorCompileId, string[]> = {
  "linux-x64": ["duckdb.node", "libduckdb.so"],
  "linux-arm64": ["duckdb.node", "libduckdb.so"],
  "darwin-arm64": ["duckdb.node", "libduckdb.dylib"],
  "darwin-x64": ["duckdb.node", "libduckdb.dylib"],
};

export function collectorArtifactName(id: CollectorCompileId): string {
  return `rig-analytics-collector-${id}`;
}

export function collectorBindingId(id: CollectorCompileId): string {
  return id;
}

export function collectorRuntimeFiles(id: CollectorCompileId): string[] {
  return RUNTIME_FILES[id];
}

export function collectorCompileArgv(
  id: CollectorCompileId,
  outDir: string,
  entry = "collector/src/main.ts",
): string[] {
  return [
    "bun",
    "build",
    "--compile",
    `--target=${BUN_TARGET[id]}`,
    `--outfile=${join(outDir, collectorArtifactName(id))}`,
    entry,
  ];
}

export function collectorBindingDir(
  id: CollectorCompileId,
  requireImpl: NodeRequire = createRequire(import.meta.url),
): string {
  const pkg = `@duckdb/node-bindings-${collectorBindingId(id)}/package.json`;
  return dirname(requireImpl.resolve(pkg));
}

export function packCollectorRuntime(
  id: CollectorCompileId,
  outDir: string,
  bindingDir = collectorBindingDir(id),
): string {
  const runtimeDir = join(outDir, `${collectorArtifactName(id)}.runtime`);
  mkdirSync(runtimeDir, { recursive: true });
  for (const file of collectorRuntimeFiles(id)) {
    const src = join(bindingDir, file);
    if (!existsSync(src)) {
      throw new Error(`missing DuckDB runtime file ${src}`);
    }
    cpSync(src, join(runtimeDir, file));
  }
  const archive = `${runtimeDir}.tar.gz`;
  const tar = Bun.spawnSync(["tar", "-czf", archive, "-C", runtimeDir, "."]);
  if (tar.exitCode !== 0) {
    throw new Error(`pack ${archive} failed:\n${tar.stderr}`);
  }
  return archive;
}

export function compileCollectorTarget(
  id: CollectorCompileId,
  outDir: string,
  cwd = join(import.meta.dir, "../.."),
): string {
  mkdirSync(outDir, { recursive: true });
  const outfile = join(outDir, collectorArtifactName(id));
  const result = Bun.spawnSync(collectorCompileArgv(id, outDir), {
    cwd,
    stdout: "pipe",
    stderr: "pipe",
  });
  if (result.exitCode !== 0) {
    throw new Error(`compile ${id} failed:\n${result.stdout}${result.stderr}`);
  }
  chmodSync(outfile, 0o755);
  packCollectorRuntime(id, outDir);
  return outfile;
}

export function compileCollectors(
  outDir: string,
  ids: CollectorCompileId[] = COLLECTOR_COMPILE_IDS,
  cwd?: string,
): string[] {
  return ids.map((id) => compileCollectorTarget(id, outDir, cwd));
}
