#!/usr/bin/env bun
import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { startCollector } from "../../../collector/src/serve.ts";
import { collectorEnv, panelEnv } from "./env.ts";
import { initRepo } from "./init.ts";
import { productRoot } from "./paths.ts";
import { commandPath, createCliTelemetry, shouldSkip } from "../../analytics/src/cli.ts";
import pkg from "../package.json";

/** Public write key of the hosted SlopKit collector (instance `slopkit`). */
export const ANALYTICS_WRITE_KEY = "sk_6740c26539eaf391f80516df050c67942dfa337077a076b1";
export const KNOWN_PATHS = ["collector", "panel", "init"];

export type RatIo = {
  cwd: string;
  env: Record<string, string | undefined>;
  stdout: { write(s: string): void };
  stderr?: { write(s: string): void };
  /** Called once a long-running command is serving. */
  onServing?: () => void;
};

const USAGE = `rat              the collector
rat panel        start the local panel
rat init [dir]   copy the template into a panel repo
rat analytics [on|off]   show or change anonymous telemetry
`;

function applyEnv(env: Record<string, string>) {
  for (const [key, value] of Object.entries(env)) {
    process.env[key] = value;
  }
}

function stayAlive(): Promise<number> {
  return new Promise(() => {});
}

export async function runRat(args: string[], io: RatIo): Promise<number> {
  const stderr = io.stderr ?? io.stdout;
  const [cmd, ...rest] = args;
  if (cmd === "help" || cmd === "-h" || cmd === "--help") {
    io.stdout.write(USAGE);
    return 0;
  }
  if (cmd === "init") {
    const dest = rest[0] ? resolve(io.cwd, rest[0]) : io.cwd;
    return initRepo(dest, { stdout: io.stdout, stderr });
  }
  process.chdir(io.cwd);
  if (cmd === "panel") {
    applyEnv(panelEnv(io.cwd, io.env));
    const sibling = process.env.RAT_PANEL ?? join(dirname(process.execPath), "rat-panel");
    if (existsSync(sibling)) {
      const proc = Bun.spawn([sibling], {
        cwd: io.cwd,
        env: process.env,
        stdout: "inherit",
        stderr: "inherit",
        stdin: "inherit",
      });
      return proc.exited;
    }
    const { startPanel } = await import(join(productRoot(), "panel/src/serve.ts"));
    startPanel(process.env);
    io.onServing?.();
    return stayAlive();
  }
  if (!cmd || cmd === "collector") {
    applyEnv(collectorEnv(io.cwd, io.env));
    await startCollector(process.env);
    io.onServing?.();
    return stayAlive();
  }
  stderr.write(`rat: unknown command ${cmd}\n`);
  return 1;
}

/** The command telemetry sees: `rat` alone runs the collector. */
export function telemetryArgs(args: string[]): string[] {
  return args.length === 0 ? ["collector"] : args;
}

if (import.meta.main) {
  const args = Bun.argv.slice(2);
  const telemetry = createCliTelemetry({
    product: "rat",
    version: pkg.version,
    writeKey: ANALYTICS_WRITE_KEY,
  });
  if (args[0] === "analytics") {
    process.exit(args.length > 2 ? 2 : telemetry.command(args[1]));
  }
  const seen = telemetryArgs(args);
  const command = commandPath(seen, KNOWN_PATHS);
  const started = performance.now();
  // The collector and the panel run until they are killed, so they record
  // once they are serving instead of on exit.
  const onServing = () => {
    if (!shouldSkip(seen) && telemetry.enabled()) {
      void telemetry.record(command, 0, performance.now() - started);
    }
  };
  process.exit(
    await telemetry.run(seen, command, () =>
      runRat(args, {
        cwd: process.cwd(),
        env: process.env,
        stdout: process.stdout,
        stderr: process.stderr,
        onServing,
      }),
    ),
  );
}
