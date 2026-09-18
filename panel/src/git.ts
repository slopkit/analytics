import { existsSync, mkdirSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";

export type EnsurePanelRepoResult =
  | { ok: true; repo: string }
  | { ok: false; conflicts: string[] }
  | { ok: false; message: string };

function git(args: string[], cwd?: string) {
  const result = Bun.spawnSync(["git", ...args], {
    cwd,
    stdout: "pipe",
    stderr: "pipe",
    env: {
      ...process.env,
      GIT_TERMINAL_PROMPT: "0",
      GIT_AUTHOR_NAME: process.env.GIT_AUTHOR_NAME ?? "panel",
      GIT_AUTHOR_EMAIL: process.env.GIT_AUTHOR_EMAIL ?? "panel@localhost",
      GIT_COMMITTER_NAME: process.env.GIT_COMMITTER_NAME ?? "panel",
      GIT_COMMITTER_EMAIL: process.env.GIT_COMMITTER_EMAIL ?? "panel@localhost",
    },
  });
  return {
    ok: result.exitCode === 0,
    stdout: new TextDecoder().decode(result.stdout).trim(),
    stderr: new TextDecoder().decode(result.stderr).trim(),
  };
}

function hasGit(dir: string) {
  return existsSync(join(dir, ".git"));
}

export function repoHead(repo: string): string | undefined {
  const result = git(["rev-parse", "HEAD"], repo);
  return result.ok ? result.stdout : undefined;
}

function rebaseOrigin(repo: string, url: string, branch: string): EnsurePanelRepoResult {
  const origin = git(["remote", "get-url", "origin"], repo);
  if (!origin.ok) {
    const added = git(["remote", "add", "origin", url], repo);
    if (!added.ok) return { ok: false, message: added.stderr || added.stdout };
  } else if (origin.stdout !== url) {
    git(["remote", "set-url", "origin", url], repo);
  }
  const fetch = git(["fetch", "origin", branch], repo);
  if (!fetch.ok) return { ok: false, message: fetch.stderr || fetch.stdout };
  const rebase = git(["rebase", `origin/${branch}`], repo);
  if (rebase.ok) return { ok: true, repo };
  const names = git(["diff", "--name-only", "--diff-filter=U"], repo);
  if (names.ok && names.stdout) {
    return { ok: false, conflicts: names.stdout.split("\n").filter(Boolean) };
  }
  git(["rebase", "--abort"], repo);
  return { ok: false, message: rebase.stderr || rebase.stdout };
}

export async function ensurePanelRepo(
  dest: string,
  url: string,
  branch: string,
): Promise<EnsurePanelRepoResult> {
  if (!url) return { ok: true, repo: dest };
  if (hasGit(dest)) return rebaseOrigin(dest, url, branch);
  if (existsSync(dest)) rmSync(dest, { recursive: true, force: true });
  mkdirSync(dirname(dest), { recursive: true });
  const cloned = git(["clone", "--branch", branch, "--single-branch", url, dest]);
  if (!cloned.ok) return { ok: false, message: cloned.stderr || cloned.stdout };
  return { ok: true, repo: dest };
}
