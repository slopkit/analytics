import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { initRepo } from "../src/init.ts";
import { collectorUrls, runPanel } from "../src/panel.ts";
import { cleanEnv } from "./clean-env.ts";

const root = join(import.meta.dir, "../../..");
const cli = join(import.meta.dir, "../src/cli.ts");
const quiet = { stdout: { write() {} }, stderr: { write() {} } };

async function refusal(cwd: string, env: Record<string, string>) {
  let text = "";
  const code = await runPanel({ cwd, env, stderr: { write: (s) => (text += s) } });
  return { code, text };
}

describe("rat panel", () => {
  test("says so when gawk is missing", async () => {
    const { code, text } = await refusal(tmpdir(), { RAT_GAWK: "/nowhere/gawk" });
    expect(code).toBe(1);
    expect(text).toContain("gawk");
  });

  test("says how to make a panel repo", async () => {
    const cwd = mkdtempSync(join(tmpdir(), "rat-panel-"));
    const { code, text } = await refusal(cwd, { RAT_GAWK: process.execPath });
    expect(code).toBe(1);
    expect(text).toContain("rat init");
  });

  test("finds the collectors in the config", () => {
    expect(
      collectorUrls(
        "providers:\n  - type: analytics\n    providerUri: http://a\n  - type: gitlab\n    providerUri: http://b\n",
      ),
    ).toEqual(["http://a"]);
    expect(collectorUrls("providers: [")).toEqual([]);
    expect(collectorUrls("")).toEqual([]);
  });
});

/** A port that was free a moment ago. */
function freePort(): number {
  const server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => new Response() });
  const { port } = server;
  void server.stop(true);
  return port!;
}

async function eventually<T>(what: string, attempt: () => Promise<T | undefined>): Promise<T> {
  const deadline = Date.now() + 60_000;
  let last: unknown;
  while (Date.now() < deadline) {
    try {
      const value = await attempt();
      if (value !== undefined) return value;
    } catch (err) {
      last = err;
    }
    await Bun.sleep(250);
  }
  throw new Error(`${what}: ${String(last ?? "nothing came")}`);
}

// Needs a gawk binary: CI downloads the released one into RAT_GAWK.
describe.skipIf(!process.env.RAT_GAWK)("a repo from rat init, on gawk", () => {
  const repo = mkdtempSync(join(tmpdir(), "rat-gawk-"));
  const http = freePort();
  const quack = freePort();
  const panel = freePort();
  const collector = `http://127.0.0.1:${http}`;
  const base = `http://127.0.0.1:${panel}`;
  const env = {
    ...cleanEnv(),
    COLLECTOR_HTTP_PORT: String(http),
    COLLECTOR_QUACK_URI: `quack:127.0.0.1:${quack}`,
    GAWK_HTTP_PORT: String(panel),
  };
  // Each in a process group of its own, so that `afterAll` reaches gawk too.
  const spawn = (args: string[]) =>
    Bun.spawn([process.execPath, ...args], {
      cwd: repo,
      env,
      stdout: "inherit",
      stderr: "inherit",
      detached: true,
    });
  const running: ReturnType<typeof spawn>[] = [];

  const cache = async (name: string): Promise<Record<string, unknown>[]> => {
    const res = await fetch(`${base}/api/cache/${name}`);
    if (!res.ok) throw new Error(`${name}: ${res.status} ${await res.text()}`);
    return res.json();
  };

  beforeAll(async () => {
    expect(initRepo(repo, quiet)).toBe(0);
    const config = join(repo, "config.yaml");
    const text = await Bun.file(config).text();
    writeFileSync(config, text.replace(":7410", `:${http}`).replace(":9494", `:${quack}`));
    // The panel first: it waits for the collector.
    running.push(spawn([cli, "panel"]));
    running.push(spawn([cli]));
    await eventually("collector", async () =>
      (await (await fetch(`${collector}/health`)).text()) === "ok" ? true : undefined,
    );
    const seed = Bun.spawnSync([process.execPath, join(root, "scripts/seed.ts")], {
      env: { ...env, COLLECTOR_URL: collector },
    });
    expect(seed.stderr.toString()).toBe("");
  }, 90_000);

  afterAll(async () => {
    // Where cram runs gawk in a sandbox, a signal to the sandbox alone leaves gawk
    // running, and it holds the job's output open. Ctrl-C signals the group as well.
    for (const proc of running) process.kill(-proc.pid, "SIGTERM");
    await Promise.all(running.map((proc) => proc.exited));
  });

  test("every query has rows", async () => {
    const queries = await eventually("queries", async () => {
      const index = (await (await fetch(`${base}/cache/index.json`)).json()) as {
        name: string;
        status: string;
        error: string | null;
        rows: number;
      }[];
      const broken = index.filter((query) => query.status !== "ok");
      if (broken.length > 0) throw new Error(JSON.stringify(broken));
      if (index.some((query) => query.rows === 0)) throw new Error(JSON.stringify(index));
      return index;
    });
    const files = [...new Bun.Glob("*.sql").scanSync(join(repo, "queries"))];
    expect(queries.map((query) => query.name).sort()).toEqual(
      files.map((file) => file.replace(".sql", "")).sort(),
    );
  }, 90_000);

  test("every page is served and uses only queries of the repo", async () => {
    const files = [...new Bun.Glob("*.mdx").scanSync(join(repo, "pages"))];
    expect(files.sort()).toEqual(["events.mdx", "infer.mdx", "metrics.mdx"]);
    for (const file of files) {
      const res = await fetch(`${base}/p/${file.replace(".mdx", "")}`);
      expect(res.status).toBe(200);
      const text = await Bun.file(join(repo, "pages", file)).text();
      for (const [, name] of text.matchAll(/query="([^"]+)"/g)) {
        expect((await cache(name!)).length).toBeGreaterThan(0);
      }
    }
  }, 30_000);

  test("a new event shows up, and Promote makes a view of it", async () => {
    const sent = await fetch(`${collector}/v1/track`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        type: "track",
        event: "Just Sent",
        userId: "u1",
        properties: { plan: "pro" },
      }),
    });
    expect(sent.status).toBe(200);
    const row = await eventually("the event", async () =>
      (await cache("infer")).find((found) => found.name === "Just Sent"),
    );
    expect(row).toMatchObject({ kind: "event", n: 1, fields: ["plan"] });

    const promoted = await fetch(`${base}/api/catalog`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        kind: "event",
        name: "Just Sent",
        fields: [{ key: "plan", type: "VARCHAR" }],
      }),
    });
    expect(await promoted.json()).toEqual({ path: "catalog/events/Just Sent.struct" });
    writeFileSync(
      join(repo, "queries/plans.sql"),
      "SELECT properties.plan AS plan FROM ev_just_sent\n",
    );
    expect(await eventually("the view", () => cache("plans"))).toEqual([{ plan: "pro" }]);
  }, 120_000);
});
