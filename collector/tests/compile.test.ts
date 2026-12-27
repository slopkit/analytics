import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import {
  COLLECTOR_COMPILE_IDS,
  collectorArtifactName,
  collectorBindingDir,
  collectorBindingId,
  collectorCompileArgv,
  collectorRuntimeFiles,
  packCollectorRuntime,
} from "../src/compile.ts";

describe("collector compile matrix", () => {
  test("publishes linux and macOS targets", () => {
    expect(COLLECTOR_COMPILE_IDS).toEqual([
      "linux-x64",
      "linux-arm64",
      "darwin-arm64",
      "darwin-x64",
    ]);
  });

  test("names artifacts the way rig install.sh downloads them", () => {
    expect(collectorArtifactName("linux-x64")).toBe("rig-analytics-collector-linux-x64");
    expect(collectorArtifactName("darwin-arm64")).toBe(
      "rig-analytics-collector-darwin-arm64",
    );
  });

  test("uses official Bun targets and the matching DuckDB binding", () => {
    expect(collectorCompileArgv("linux-x64", "/tmp/out")).toEqual([
      "bun",
      "build",
      "--compile",
      "--target=bun-linux-x64-baseline",
      "--outfile=/tmp/out/rig-analytics-collector-linux-x64",
      "collector/src/main.ts",
    ]);
    expect(collectorBindingId("linux-x64")).toBe("linux-x64");
    expect(collectorBindingId("linux-arm64")).toBe("linux-arm64");
    expect(collectorBindingId("darwin-arm64")).toBe("darwin-arm64");
    expect(collectorBindingId("darwin-x64")).toBe("darwin-x64");
    expect(collectorRuntimeFiles("linux-x64")).toEqual(["duckdb.node", "libduckdb.so"]);
    expect(collectorRuntimeFiles("darwin-arm64")).toEqual([
      "duckdb.node",
      "libduckdb.dylib",
    ]);
  });

  test("resolves each DuckDB binding from the repo root", () => {
    for (const id of COLLECTOR_COMPILE_IDS) {
      const dir = collectorBindingDir(id);
      expect(existsSync(join(dir, "package.json"))).toBe(true);
      for (const file of collectorRuntimeFiles(id)) {
        expect(existsSync(join(dir, file))).toBe(true);
      }
    }
  });

  test("packs the DuckDB binding files into a runtime tarball", () => {
    const root = mkdtempSync(join(tmpdir(), "pa-root-"));
    mkdirSync(join(root, "packages/web-analytics/dist"), { recursive: true });
    writeFileSync(
      join(root, "packages/web-analytics/dist/sdk.js"),
      "globalThis.slopkit = { init() {} };",
    );
    const binding = mkdtempSync(join(tmpdir(), "pa-bind-"));
    writeFileSync(join(binding, "duckdb.node"), "node");
    writeFileSync(join(binding, "libduckdb.so"), "so");
    const outDir = mkdtempSync(join(tmpdir(), "pa-out-"));
    const archive = packCollectorRuntime("linux-x64", outDir, binding, root);
    expect(archive).toBe(join(outDir, "rig-analytics-collector-linux-x64.runtime.tar.gz"));
    expect(
      readFileSync(
        join(outDir, "rig-analytics-collector-linux-x64.runtime/sdk.js"),
        "utf8",
      ),
    ).toContain("slopkit");
    const unpacked = join(outDir, "unpacked");
    mkdirSync(unpacked);
    expect(Bun.spawnSync(["tar", "-xzf", archive, "-C", unpacked]).exitCode).toBe(0);
    expect(Bun.file(join(unpacked, "libduckdb.so")).size).toBeGreaterThan(0);
    expect(readFileSync(join(unpacked, "sdk.js"), "utf8")).toContain("slopkit");
  });
});

describe("collector docker workspaces", () => {
  test("image copies every workspace package.json before bun install", () => {
    const root = join(import.meta.dir, "../..");
    const workspaces = (
      JSON.parse(readFileSync(join(root, "package.json"), "utf8")) as {
        workspaces: string[];
      }
    ).workspaces;
    const dockerfile = readFileSync(join(root, "deploy/collector.Dockerfile"), "utf8");
    for (const workspace of workspaces) {
      expect(dockerfile).toContain(`COPY ${workspace}/package.json`);
    }
    expect(dockerfile).toContain("RUN bun run build:sdk");
  });
});
