import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ensurePanelRepo, panelRepoStatus } from "../src/git.ts";

function git(args: string[], cwd: string) {
  const result = Bun.spawnSync(["git", ...args], {
    cwd,
    stdout: "pipe",
    stderr: "pipe",
    env: {
      ...process.env,
      GIT_TERMINAL_PROMPT: "0",
      GIT_AUTHOR_NAME: "test",
      GIT_AUTHOR_EMAIL: "test@example.com",
      GIT_COMMITTER_NAME: "test",
      GIT_COMMITTER_EMAIL: "test@example.com",
    },
  });
  if (result.exitCode !== 0) {
    throw new Error(new TextDecoder().decode(result.stderr) || new TextDecoder().decode(result.stdout));
  }
  return new TextDecoder().decode(result.stdout).trim();
}

function initRemote(name: string) {
  const remote = mkdtempSync(join(tmpdir(), `${name}-remote-`));
  git(["init", "-b", "main"], remote);
  mkdirSync(join(remote, "pages"), { recursive: true });
  writeFileSync(join(remote, "pages", "index.mdx"), "# remote\n");
  git(["add", "pages/index.mdx"], remote);
  git(["-c", "user.name=test", "-c", "user.email=test@example.com", "commit", "-m", "init"], remote);
  return remote;
}

describe("ensurePanelRepo", () => {
  test("clones PANEL_REPO_URL when the dest has no git repo", async () => {
    const remote = initRemote("panel");
    const dest = join(mkdtempSync(join(tmpdir(), "panel-dest-")), "repo");
    const result = await ensurePanelRepo(dest, remote, "main");
    expect(result).toEqual({ ok: true, repo: dest });
    expect(await Bun.file(join(dest, "pages", "index.mdx")).text()).toBe("# remote\n");
    expect(git(["remote", "get-url", "origin"], dest)).toBe(remote);
  });

  test("replaces a leftover non-git dest when a URL is set", async () => {
    const remote = initRemote("panel-replace");
    const dest = mkdtempSync(join(tmpdir(), "panel-leftover-"));
    writeFileSync(join(dest, "stale.txt"), "old template copy");
    const result = await ensurePanelRepo(dest, remote, "main");
    expect(result).toEqual({ ok: true, repo: dest });
    expect(await Bun.file(join(dest, "pages", "index.mdx")).text()).toBe("# remote\n");
    expect(existsSync(join(dest, "stale.txt"))).toBe(false);
  });

  test("fetches and rebases an existing clone", async () => {
    const remote = initRemote("panel-rebase");
    const dest = join(mkdtempSync(join(tmpdir(), "panel-clone-")), "repo");
    expect(await ensurePanelRepo(dest, remote, "main")).toEqual({ ok: true, repo: dest });
    writeFileSync(join(remote, "pages", "index.mdx"), "# updated\n");
    git(["add", "pages/index.mdx"], remote);
    git(["-c", "user.name=test", "-c", "user.email=test@example.com", "commit", "-m", "update"], remote);
    expect(await ensurePanelRepo(dest, remote, "main")).toEqual({ ok: true, repo: dest });
    expect(await Bun.file(join(dest, "pages", "index.mdx")).text()).toBe("# updated\n");
  });

  test("stops on rebase conflict and lists paths", async () => {
    const remote = initRemote("panel-conflict");
    const dest = join(mkdtempSync(join(tmpdir(), "panel-conflict-clone-")), "repo");
    expect(await ensurePanelRepo(dest, remote, "main")).toEqual({ ok: true, repo: dest });
    writeFileSync(join(dest, "pages", "index.mdx"), "# local\n");
    git(["add", "pages/index.mdx"], dest);
    git(["-c", "user.name=test", "-c", "user.email=test@example.com", "commit", "-m", "local"], dest);
    writeFileSync(join(remote, "pages", "index.mdx"), "# remote-change\n");
    git(["add", "pages/index.mdx"], remote);
    git(["-c", "user.name=test", "-c", "user.email=test@example.com", "commit", "-m", "remote"], remote);
    const result = await ensurePanelRepo(dest, remote, "main");
    expect(result.ok).toBe(false);
    if (result.ok) throw new Error("expected conflict");
    expect("conflicts" in result && result.conflicts).toContain("pages/index.mdx");
  });
});

test("panelRepoStatus compares local HEAD to origin after fetch", async () => {
  const remote = initRemote("panel-status");
  const dest = join(mkdtempSync(join(tmpdir(), "panel-status-clone-")), "repo");
  expect(await ensurePanelRepo(dest, remote, "main")).toEqual({ ok: true, repo: dest });
  const first = panelRepoStatus(dest, remote, "main");
  expect(first.behind).toBe(false);
  expect(first.local?.sha).toBe(first.remote?.sha);
  expect(first.local?.title).toBe("init");
  writeFileSync(join(remote, "pages", "index.mdx"), "# later\n");
  git(["add", "pages/index.mdx"], remote);
  git(["-c", "user.name=test", "-c", "user.email=test@example.com", "commit", "-m", "later"], remote);
  const stale = panelRepoStatus(dest, remote, "main");
  expect(stale.behind).toBe(true);
  expect(stale.remote?.title).toBe("later");
  expect(stale.local?.title).toBe("init");
});
