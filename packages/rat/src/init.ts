import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { templateRoot } from "./paths.ts";

export type InitIo = {
  stdout: { write(s: string): void };
  stderr: { write(s: string): void };
};

/** Keep the store and the cache out of git when the repo has a .gitignore. */
function ignoreData(root: string) {
  const path = join(root, ".gitignore");
  const text = readFileSync(path, "utf8");
  const lines = new Set(text.split("\n"));
  const missing = readFileSync(join(templateRoot(), ".gitignore"), "utf8")
    .split("\n")
    .filter((line) => line !== "" && !lines.has(line));
  if (missing.length === 0) return;
  const gap = text === "" || text.endsWith("\n") ? "" : "\n";
  writeFileSync(path, `${text}${gap}${missing.join("\n")}\n`);
}

export function initRepo(dest: string, io: InitIo): number {
  const root = resolve(dest);
  // The template would replace files of the same name.
  const taken = readdirSync(templateRoot()).filter((name) => existsSync(join(root, name)));
  const blocking = taken.filter((name) => name !== ".gitignore" && name !== "data");
  if (blocking.length > 0) {
    io.stderr.write(`rat init: ${blocking.join(", ")} already exists here\n`);
    return 1;
  }
  mkdirSync(root, { recursive: true });
  cpSync(templateRoot(), root, { recursive: true, force: false });
  ignoreData(root);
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
