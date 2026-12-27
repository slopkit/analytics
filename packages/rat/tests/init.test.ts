import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runRat } from "../src/cli.ts";

function emptyDir() {
  return mkdtempSync(join(tmpdir(), "rat-init-"));
}

describe("rat init", () => {
  test("writes a panel repo from the template and inits git", async () => {
    const dest = emptyDir();
    const logs: string[] = [];
    const code = await runRat(["init", dest], {
      cwd: emptyDir(),
      env: process.env,
      stdout: { write: (s) => logs.push(s) },
    });
    expect(code).toBe(0);
    expect(existsSync(join(dest, "catalog/events/Signed Up.struct"))).toBe(true);
    expect(existsSync(join(dest, "queries/events_counts.sql"))).toBe(true);
    expect(existsSync(join(dest, "components/Chart.tsx"))).toBe(true);
    expect(existsSync(join(dest, "data/.gitkeep"))).toBe(true);
    expect(existsSync(join(dest, ".gitignore"))).toBe(true);
    expect(existsSync(join(dest, ".git"))).toBe(true);
    expect(logs.join("")).toContain("initialized");
  });

  test("uses the working directory when no path is given", async () => {
    const dest = emptyDir();
    const code = await runRat(["init"], {
      cwd: dest,
      env: process.env,
      stdout: { write: () => {} },
    });
    expect(code).toBe(0);
    expect(existsSync(join(dest, "catalog/events/Signed Up.struct"))).toBe(true);
  });

  test("refuses a directory that already has a catalog", async () => {
    const dest = emptyDir();
    mkdirSync(join(dest, "catalog"));
    writeFileSync(join(dest, "catalog", "already"), "no");
    const logs: string[] = [];
    const code = await runRat(["init", dest], {
      cwd: dest,
      env: process.env,
      stdout: { write: (s) => logs.push(s) },
      stderr: { write: (s) => logs.push(s) },
    });
    expect(code).not.toBe(0);
    expect(logs.join("")).toMatch(/already/i);
  });
});
