import { expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { PanelConfig } from "../src/config.ts";
import { openPanelDb } from "../src/db.ts";
import { ensurePanelRepo, type RepoStatus } from "../src/git.ts";
import { startPanelHttp, type PanelState } from "../src/http.ts";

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

async function readyRepoPanel() {
  const dir = await mkdtemp(join(tmpdir(), "pa-http-repo-"));
  const remote = join(dir, "remote");
  mkdirSync(join(remote, "pages"), { recursive: true });
  git(["init", "-b", "main"], remote);
  writeFileSync(join(remote, "pages", "index.mdx"), "# remote\n");
  git(["add", "pages/index.mdx"], remote);
  git(["-c", "user.name=test", "-c", "user.email=test@example.com", "commit", "-m", "init"], remote);
  const repo = join(dir, "panel");
  await ensurePanelRepo(repo, remote, "main");
  const panel = await openPanelDb(join(dir, "p.duckdb"));
  const cfg = {
    instance: "local",
    quackUri: "quack:localhost",
    quackToken: "panel-token",
    collectorUrl: "http://127.0.0.1:7410",
    collectorDuckdbPath: "",
    panelDuckdbPath: join(dir, "p.duckdb"),
    cacheDir: join(dir, "cache"),
    repoRoot: repo,
    repoUrl: remote,
    repoBranch: "main",
    maxBytes: 33_554_432,
    maxRows: 500_000,
    httpHost: "127.0.0.1",
    httpPort: 0,
    internalToken: "test-secret",
  } satisfies PanelConfig;
  const state: PanelState = { cfg, db: panel, panelCatalog: "p", entries: [] };
  const http = startPanelHttp(
    { httpHost: "127.0.0.1", httpPort: 0, internalToken: cfg.internalToken },
    Promise.resolve({ state, ui: { dist: join(dir, "missing-dist") } }),
  );
  return { dir, remote, panel, http };
}

test("GET /api/repo shows local and remote commits", async () => {
  const { dir, remote, panel, http } = await readyRepoPanel();
  try {
    writeFileSync(join(remote, "pages", "index.mdx"), "# later\n");
    git(["add", "pages/index.mdx"], remote);
    git(["-c", "user.name=test", "-c", "user.email=test@example.com", "commit", "-m", "later"], remote);
    const res = await fetch(`${http.url}/api/repo`);
    expect(res.status).toBe(200);
    const body = (await res.json()) as RepoStatus;
    expect(body.behind).toBe(true);
    expect(body.local?.title).toBe("init");
    expect(body.remote?.title).toBe("later");
  } finally {
    http.stop();
    await panel.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("POST /api/repo/pull rebases onto origin", async () => {
  const { dir, remote, panel, http } = await readyRepoPanel();
  try {
    writeFileSync(join(remote, "pages", "index.mdx"), "# later\n");
    git(["add", "pages/index.mdx"], remote);
    git(["-c", "user.name=test", "-c", "user.email=test@example.com", "commit", "-m", "later"], remote);
    const res = await fetch(`${http.url}/api/repo/pull`, { method: "POST" });
    expect(res.status).toBe(200);
    const body = (await res.json()) as RepoStatus;
    expect(body.behind).toBe(false);
    expect(body.local?.title).toBe("later");
    const notify = await fetch(`${http.url}/internal/repo-pull`, {
      method: "POST",
      headers: { "X-Internal-Token": "test-secret" },
    });
    expect(notify.status).toBe(200);
  } finally {
    http.stop();
    await panel.close();
    await rm(dir, { recursive: true, force: true });
  }
});
