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

export type RepoCommit = {
  sha: string;
  date: string;
  title: string;
};

export function repoCommit(repo: string, rev = "HEAD"): RepoCommit | undefined {
  const result = git(["log", "-1", "--format=%H%x09%cI%x09%s", rev], repo);
  if (!result.ok || !result.stdout) return;
  const [sha, date, title] = result.stdout.split("\t");
  if (!sha || !date) return;
  return { sha, date, title: title ?? "" };
}

function pointOrigin(repo: string, url: string): { ok: true } | { ok: false; message: string } {
  const origin = git(["remote", "get-url", "origin"], repo);
  if (!origin.ok) {
    const added = git(["remote", "add", "origin", url], repo);
    if (!added.ok) return { ok: false, message: added.stderr || added.stdout };
    return { ok: true };
  }
  if (origin.stdout !== url) git(["remote", "set-url", "origin", url], repo);
  return { ok: true };
}

function fetchOrigin(repo: string, url: string, branch: string): { ok: true } | { ok: false; message: string } {
  const pointed = pointOrigin(repo, url);
  if (!pointed.ok) return pointed;
  const fetch = git(["fetch", "origin", branch], repo);
  if (!fetch.ok) return { ok: false, message: fetch.stderr || fetch.stdout };
  return { ok: true };
}

export type RepoStatus = {
  local: RepoCommit | null;
  remote: RepoCommit | null;
  behind: boolean;
};

export function panelRepoStatus(repo: string, url: string, branch: string): RepoStatus {
  if (url && hasGit(repo)) fetchOrigin(repo, url, branch);
  const local = hasGit(repo) ? (repoCommit(repo) ?? null) : null;
  const remote = url && hasGit(repo) ? (repoCommit(repo, `origin/${branch}`) ?? null) : null;
  return { local, remote, behind: Boolean(local && remote && local.sha !== remote.sha) };
}

function rebaseOrigin(repo: string, url: string, branch: string): EnsurePanelRepoResult {
  const fetch = fetchOrigin(repo, url, branch);
  if (!fetch.ok) return { ok: false, message: fetch.message };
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
