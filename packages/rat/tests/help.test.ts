import { describe, expect, test } from "bun:test";
import { runRat } from "../src/cli.ts";

describe("rat help", () => {
  test("prints the three commands", async () => {
    const logs: string[] = [];
    const code = await runRat(["help"], {
      cwd: "/tmp",
      env: {},
      stdout: { write: (s) => logs.push(s) },
    });
    expect(code).toBe(0);
    const text = logs.join("");
    expect(text).toContain("the collector");
    expect(text).toContain("rat init");
    expect(text).toContain("rat panel");
    expect(text).toMatch(/^rat\b/m);
  });

  test("rejects an unknown command", async () => {
    const logs: string[] = [];
    const code = await runRat(["snitch"], {
      cwd: "/tmp",
      env: {},
      stdout: { write: (s) => logs.push(s) },
      stderr: { write: (s) => logs.push(s) },
    });
    expect(code).not.toBe(0);
    expect(logs.join("")).toContain("unknown command");
  });
});
