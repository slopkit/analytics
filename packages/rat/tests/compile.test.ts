import { describe, expect, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  packRatRuntime,
  RAT_COMPILE_IDS,
  ratArtifactName,
  ratCompileArgv,
  ratRuntimeName,
} from "../src/compile.ts";
import { collectorBindingDir, collectorRuntimeFiles } from "../../../collector/src/compile.ts";

describe("rat compile matrix", () => {
  test("publishes linux and macOS binaries", () => {
    expect(RAT_COMPILE_IDS).toEqual([
      "linux-x64",
      "linux-arm64",
      "darwin-arm64",
      "darwin-x64",
    ]);
  });

  test("names the downloadable binary rat-<os>-<arch>", () => {
    expect(ratArtifactName("linux-x64")).toBe("rat-linux-x64");
    expect(ratArtifactName("darwin-arm64")).toBe("rat-darwin-arm64");
    expect(ratRuntimeName("linux-x64")).toBe("rat-linux-x64.runtime");
  });

  test("compiles the CLI, not bun run", () => {
    expect(ratCompileArgv("linux-x64", "/tmp/out")).toEqual([
      "bun",
      "build",
      "--compile",
      "--target=bun-linux-x64-baseline",
      "--outfile=/tmp/out/rat-linux-x64",
      "packages/rat/src/cli.ts",
    ]);
    expect(ratCompileArgv("linux-x64", "/tmp/out").join(" ")).not.toContain("bun run");
  });

  test("reuses the collector DuckDB bindings", () => {
    for (const id of RAT_COMPILE_IDS) {
      const dir = collectorBindingDir(id);
      expect(existsSync(join(dir, "package.json"))).toBe(true);
      for (const file of collectorRuntimeFiles(id)) {
        expect(existsSync(join(dir, file))).toBe(true);
      }
    }
  });

  test("packs the web analytics SDK into the rat runtime", () => {
    const root = mkdtempSync(join(tmpdir(), "rat-compile-"));
    const outDir = join(root, "out");
    const bindingDir = join(root, "bindings");
    try {
      mkdirSync(join(root, "template"), { recursive: true });
      writeFileSync(join(root, "template", "README.md"), "template");
      mkdirSync(join(root, "packages/web-analytics/dist"), { recursive: true });
      writeFileSync(
        join(root, "packages/web-analytics/dist/sdk.js"),
        "globalThis.slopkit = { init() {} };",
      );
      mkdirSync(bindingDir, { recursive: true });
      for (const file of collectorRuntimeFiles("linux-x64")) {
        writeFileSync(join(bindingDir, file), file);
      }

      packRatRuntime("linux-x64", outDir, root, bindingDir);

      expect(
        readFileSync(join(outDir, "rat-linux-x64.runtime/sdk.js"), "utf8"),
      ).toContain("slopkit");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
