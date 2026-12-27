import { describe, expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { commandPath } from "../../analytics/src/cli.ts";
import { KNOWN_PATHS, telemetryArgs } from "../src/cli.ts";

const cli = join(import.meta.dir, "../src/cli.ts");

function rat(args: string[], home: string) {
  const env: Record<string, string | undefined> = {
    ...process.env,
    XDG_CONFIG_HOME: join(home, "config"),
    XDG_DATA_HOME: join(home, "data"),
  };
  delete env.DO_NOT_TRACK;
  delete env.SLOPKIT_ANALYTICS;
  return Bun.spawnSync([process.execPath, cli, ...args], { env, stdout: "pipe", stderr: "pipe" });
}

describe("rat analytics", () => {
  test("rat alone records as the collector; arguments never leave", () => {
    expect(commandPath(telemetryArgs([]), KNOWN_PATHS)).toBe("collector");
    expect(commandPath(["init", "/home/me/secret"], KNOWN_PATHS)).toBe("init");
    expect(commandPath(["snitch"], KNOWN_PATHS)).toBe("");
  });

  test("analytics off persists", () => {
    const home = mkdtempSync(join(tmpdir(), "rat-analytics-"));
    expect(rat(["analytics"], home).stdout.toString()).toBe("analytics: on\n");
    const off = rat(["analytics", "off"], home);
    expect(off.exitCode).toBe(0);
    expect(rat(["analytics"], home).stdout.toString()).toBe("analytics: off\n");
    expect(rat(["analytics", "maybe"], home).exitCode).toBe(2);
  });
});
