import { afterAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { commandPath, createCliTelemetry, parseEnabled, shouldSkip } from "../src/cli.ts";
import type { FetchLike } from "../src/types.ts";

const dirs: string[] = [];
afterAll(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
});

function telemetry(fetchImpl?: FetchLike) {
  const dir = mkdtempSync(join(tmpdir(), "sa-cli-"));
  dirs.push(dir);
  const lines: string[] = [];
  const t = createCliTelemetry({
    product: "tool",
    version: "1.2.3",
    writeKey: "sk_test",
    configDir: join(dir, "config"),
    dataDir: join(dir, "data"),
    fetchImpl,
    log: (line) => lines.push(line),
  });
  return { t, lines };
}

describe("cli telemetry", () => {
  test("commandPath keeps only known words", () => {
    const known = ["build", "config", "config set"];
    expect(commandPath(["config", "set", "k", "v"], known)).toBe("config set");
    expect(commandPath(["--json", "build", "./x"], known)).toBe("build");
    expect(commandPath(["/secret"], known)).toBe("");
  });

  test("shouldSkip covers help, version and analytics", () => {
    expect(shouldSkip([])).toBe(true);
    expect(shouldSkip(["build", "--help"])).toBe(true);
    expect(shouldSkip(["analytics", "off"])).toBe(true);
    expect(shouldSkip(["build"])).toBe(false);
    expect(shouldSkip(["release", "--version", "1.2.3"])).toBe(false);
    expect(shouldSkip(["run", "--", "node", "--help"])).toBe(false);
  });

  test("parseEnabled", () => {
    expect(parseEnabled("enabled = false # off\n")).toBe(false);
    expect(parseEnabled("x = 1\n")).toBeUndefined();
  });

  test("config round-trips and the install id is private and stable", () => {
    const { t, lines } = telemetry();
    expect(t.configEnabled()).toBe(true);
    t.setEnabled(false);
    expect(t.configEnabled()).toBe(false);
    const id = t.installId();
    expect(t.installId()).toBe(id);
    expect(lines).toHaveLength(4);
    expect(statSync(t.installIdPath).mode & 0o777).toBe(0o600);
  });

  test("build drops arguments and names product metrics", () => {
    const { t } = telemetry();
    const { event, points } = t.build("11111111-1111-4111-8111-111111111111", "build", 3, 0);
    expect(event.event).toBe("cli.command.completed");
    expect(event.properties).toMatchObject({
      product: "tool",
      command: "build",
      exitCode: 3,
      durationMs: 1,
      "tool.cli.command_count": 1,
    });
    expect(points.map((p) => p.name)).toEqual(["tool.cli.command_count", "tool.cli.duration_ms"]);
  });

  test("run records once and keeps the exit code", async () => {
    const posted: string[] = [];
    const { t } = telemetry(async (input) => {
      posted.push(String(input));
      return new Response("{}", { status: 200 });
    });
    const saved = { dnt: process.env.DO_NOT_TRACK, flag: process.env.SLOPKIT_ANALYTICS };
    delete process.env.DO_NOT_TRACK;
    delete process.env.SLOPKIT_ANALYTICS;
    try {
      expect(await t.run(["build"], "build", () => 4)).toBe(4);
      expect(posted.sort()).toEqual([
        "https://analytics.slopkit.dev/v1/batch",
        "https://analytics.slopkit.dev/v1/metrics",
      ]);
      t.setEnabled(false);
      expect(await t.run(["build"], "build", () => 0)).toBe(0);
      expect(posted).toHaveLength(2);
    } finally {
      if (saved.dnt !== undefined) process.env.DO_NOT_TRACK = saved.dnt;
      if (saved.flag !== undefined) process.env.SLOPKIT_ANALYTICS = saved.flag;
    }
  });

  test("a hung collector costs at most the send budget", async () => {
    const { t } = telemetry(() => new Promise<Response>(() => {}));
    const started = performance.now();
    await t.record("build", 0, 5);
    expect(performance.now() - started).toBeLessThan(1500);
  });
});
