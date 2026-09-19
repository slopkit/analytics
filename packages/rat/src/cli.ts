#!/usr/bin/env bun
import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { startCollector } from "../../../collector/src/serve";
import { collectorEnv, panelEnv } from "./env";
import { initRepo } from "./init";
import { productRoot } from "./paths";

export type RatIo = {
  cwd: string;
  env: Record<string, string | undefined>;
  stdout: { write(s: string): void };
  stderr?: { write(s: string): void };
};

const USAGE = `rat              the collector
rat panel        start the local panel
rat init [dir]   copy the template into a panel repo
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
    return stayAlive();
  }
  if (!cmd || cmd === "collector") {
    applyEnv(collectorEnv(io.cwd, io.env));
    await startCollector(process.env);
    return stayAlive();
  }
  stderr.write(`rat: unknown command ${cmd}\n`);
  return 1;
}

if (import.meta.main) {
  process.exit(
    await runRat(Bun.argv.slice(2), {
      cwd: process.cwd(),
      env: process.env,
      stdout: process.stdout,
      stderr: process.stderr,
    }),
  );
}
