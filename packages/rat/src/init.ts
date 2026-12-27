import { cpSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { templateRoot } from "./paths.ts";

export type InitIo = {
  stdout: { write(s: string): void };
  stderr: { write(s: string): void };
};

export function initRepo(dest: string, io: InitIo): number {
  const root = resolve(dest);
  if (existsSync(join(root, "catalog"))) {
    io.stderr.write("rat init: catalog already exists here\n");
    return 1;
  }
  mkdirSync(root, { recursive: true });
  cpSync(templateRoot(), root, { recursive: true });
  mkdirSync(join(root, "data"), { recursive: true });
  if (!existsSync(join(root, "data/.gitkeep"))) {
    writeFileSync(join(root, "data/.gitkeep"), "");
  }
  if (!existsSync(join(root, ".git"))) {
    const git = Bun.spawnSync(["git", "init", "-b", "main"], {
      cwd: root,
      stdout: "pipe",
      stderr: "pipe",
    });
    if (git.exitCode !== 0) {
      io.stderr.write(
        new TextDecoder().decode(git.stderr) || "rat init: git init failed\n",
      );
      return 1;
    }
  }
  io.stdout.write(`initialized panel repo in ${root}\n`);
  return 0;
}
