import { describe, expect, test } from "bun:test";
import { statSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  CHECKPOINT_RETRY_MS,
  Checkpointer,
  checkpointRetryNeeded,
  describeQuackQueries,
  startCheckpointRetry,
} from "../src/checkpoint.ts";
import { openCollectorDb } from "../src/db.ts";
import { startCollector, withTempDb } from "./helpers.ts";

function refusing() {
  const ran: string[] = [];
  let refuse = true;
  return {
    ran,
    allow() {
      refuse = false;
    },
    connection: {
      async run(sql: string) {
        ran.push(sql);
        if (refuse) throw new Error("other write transactions active");
      },
    } as never,
  };
}

/** Opens a write transaction on another connection and leaves it open. */
async function holdWriteTransaction(db: { instance: { connect(): Promise<any> } }) {
  const other = await db.instance.connect();
  await other.run("CREATE TABLE hold (x INTEGER)");
  await other.run("BEGIN TRANSACTION");
  await other.run("INSERT INTO hold VALUES (1)");
  return other;
}

describe("Checkpointer", () => {
  test("a brief refusal is retried without a log line", async () => {
    const logs: string[] = [];
    const fake = refusing();
    let t = 0;
    const c = new Checkpointer(fake.connection, undefined, {
      warnAfterMs: 60_000,
      log: (m) => logs.push(m),
      now: () => t,
    });
    expect(await c.run()).toBe("failed");
    expect(c.failing).toBe(true);
    t = 5_000;
    expect(await c.run()).toBe("failed");
    fake.allow();
    expect(await c.run()).toBe("ok");
    expect(c.failing).toBe(false);
    expect(logs).toEqual([]);
  });

  test("a lasting refusal warns once with the Quack queries, then recovery", async () => {
    const logs: string[] = [];
    const fake = refusing();
    let t = 0;
    const c = new Checkpointer(fake.connection, undefined, {
      warnAfterMs: 60_000,
      log: (m) => logs.push(m),
      now: () => t,
      describeBlockers: async () => "[c1 active since 08:00] SELECT 1",
    });
    expect(await c.run()).toBe("failed");
    t = 61_000;
    expect(await c.run()).toBe("failed");
    t = 90_000;
    expect(await c.run()).toBe("failed");
    expect(logs).toHaveLength(1);
    expect(logs[0]).toContain("checkpoint failing for 61 s");
    expect(logs[0]).toContain("other write transactions active");
    expect(logs[0]).toContain("quack queries running: [c1 active since 08:00] SELECT 1");
    fake.allow();
    expect(await c.run()).toBe("ok");
    expect(logs[1]).toBe("checkpoint: succeeding again after 90 s");
  });

  test("a large WAL warns at once, then each time it doubles", async () => {
    const logs: string[] = [];
    const fake = refusing();
    // This test file stands in for a WAL of a known size.
    const size = (await Bun.file(import.meta.path).arrayBuffer()).byteLength;
    const c = new Checkpointer(fake.connection, import.meta.path, {
      warnAtBytes: Math.floor(size / 4),
      log: (m) => logs.push(m),
    });
    expect(await c.run()).toBe("failed");
    expect(await c.run()).toBe("failed"); // limit doubled past the size: quiet
    expect(logs).toHaveLength(1);
    expect(logs[0]).toContain(`checkpoint failing for 0 s (wal ${size} bytes)`);
    expect(logs[0]).toContain("quack queries running: unknown");
  });

  test("an open write transaction elsewhere refuses CHECKPOINT", async () => {
    await withTempDb(async (db) => {
      const other = await holdWriteTransaction(db);
      await db.connection.run("CREATE TABLE mine AS SELECT 1 AS x");
      const logs: string[] = [];
      const c = new Checkpointer(db.connection, undefined, {
        warnAfterMs: 0,
        log: (m) => logs.push(m),
        describeBlockers: () => describeQuackQueries(db.connection),
      });
      expect(await c.run()).toBe("failed");
      expect(logs[0]).toContain("other write transactions");
      // The blocker here is a plain connection, not a Quack session.
      expect(logs[0]).toMatch(/quack queries running: (none|unknown \()/);
      await other.run("COMMIT");
      expect(await c.run()).toBe("ok");
      other.closeSync();
    });
  });
});

describe("describeQuackQueries", () => {
  const fake = (rows: object[]) =>
    ({ runAndReadAll: async () => ({ getRowObjectsJS: () => rows }) }) as never;

  test("lists each session's state, start and query", async () => {
    expect(
      await describeQuackQueries(
        fake([
          { connection_id: "A1", state: "active", started: "2026-12-16 08:00:00", query: "SELECT 1" },
          { connection_id: "B2", state: "idle", started: null, query: null },
        ]),
      ),
    ).toBe("[A1 active since 2026-12-16 08:00:00] SELECT 1 | [B2 idle since null] ");
  });

  test("says none when no session is open", async () => {
    expect(await describeQuackQueries(fake([]))).toBe("none");
  });
});

describe("ingest while checkpoints are refused", () => {
  test("still answers 200: the rows are stored", async () => {
    await startCollector({}, async ({ url, db }) => {
      const other = await holdWriteTransaction(db);
      const res = await fetch(`${url}/v1/track`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ type: "track", event: "X", userId: "u", messageId: "m-1" }),
      });
      expect(res.status).toBe(200);
      const rows = await db.connection.runAndReadAll("SELECT count(*)::INTEGER AS n FROM events");
      expect(rows.getRowObjectsJS()[0]).toEqual({ n: 1 });
      other.closeSync();
    });
  });
});

describe("checkpoint retry between ingests", () => {
  test("only retries a WAL at or above the warn size", async () => {
    const dir = await mkdtemp(join(tmpdir(), "pa-checkpoint-retry-"));
    try {
      const wal = join(dir, "collector.duckdb.wal");
      expect(checkpointRetryNeeded(wal, 10)).toBe(false);
      await writeFile(wal, "12345");
      expect(checkpointRetryNeeded(wal, 10)).toBe(false);
      await writeFile(wal, "1234567890");
      expect(checkpointRetryNeeded(wal, 10)).toBe(true);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("runs once at start and again while the WAL stays large", async () => {
    const dir = await mkdtemp(join(tmpdir(), "pa-checkpoint-retry-"));
    const wal = join(dir, "collector.duckdb.wal");
    let runs = 0;
    const fake = {
      dirty: false,
      failing: false,
      async run() {
        runs++;
        return "ok" as const;
      },
    };
    try {
      await writeFile(wal, "1234567890");
      const stop = startCheckpointRetry(fake, wal, 10, 5);
      expect(runs).toBe(1);
      await new Promise((resolve) => setTimeout(resolve, 40));
      expect(runs).toBeGreaterThan(1);
      stop();
      const stopped = runs;
      await new Promise((resolve) => setTimeout(resolve, 30));
      expect(runs).toBe(stopped);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("retries a small WAL only while the last checkpoint was refused", async () => {
    const dir = await mkdtemp(join(tmpdir(), "pa-checkpoint-retry-"));
    const wal = join(dir, "collector.duckdb.wal");
    let runs = 0;
    const fake = {
      dirty: false,
      failing: true,
      async run() {
        runs++;
        return "failed" as const;
      },
    };
    try {
      await writeFile(wal, "12");
      const stop = startCheckpointRetry(fake, wal, 10, 1_000);
      await new Promise((resolve) => setTimeout(resolve, 40));
      expect(runs).toBeGreaterThan(1);
      fake.failing = false;
      await new Promise((resolve) => setTimeout(resolve, 15));
      const settled = runs;
      await new Promise((resolve) => setTimeout(resolve, 40));
      expect(runs).toBe(settled);
      stop();
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

function track(url: string, messageId: string) {
  return fetch(`${url}/v1/track`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ type: "track", event: "X", userId: "u", messageId }),
  });
}

describe("checkpoint after ingests", () => {
  test("a burst gets one checkpoint, after every request is answered", async () => {
    await startCollector({}, async ({ url, db, cfg }) => {
      let checkpoints = 0;
      const run = db.connection.run.bind(db.connection);
      db.connection.run = ((sql: string) => {
        if (sql === "CHECKPOINT") checkpoints++;
        return run(sql);
      }) as typeof db.connection.run;
      for (let i = 0; i < 10; i++) expect((await track(url, `m-${i}`)).status).toBe(200);
      expect(checkpoints).toBe(0);
      const wal = () => statSync(`${cfg.duckdbPath}.wal`, { throwIfNoEntry: false })?.size ?? 0;
      expect(wal()).toBeGreaterThan(0);
      await new Promise((resolve) => setTimeout(resolve, CHECKPOINT_RETRY_MS + 1_000));
      expect(checkpoints).toBe(1);
      expect(wal()).toBe(0);
    });
  }, 20_000);

  test("a row stored while a checkpoint runs gets the next one, then it stops", async () => {
    let runs = 0;
    const c: Checkpointer = new Checkpointer(
      {
        async run() {
          // The first run is the one at start, the second the one for the burst.
          if (++runs === 2) c.dirty = true;
        },
      } as never,
      undefined,
    );
    const stop = startCheckpointRetry(c, "/nonexistent.wal", 10);
    for (let i = 0; i < 5; i++) c.dirty = true;
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(runs).toBe(3);
    stop();
  });

  test("a refused checkpoint warns and is retried until it lands", async () => {
    await withTempDb(async (db) => {
      const logs: string[] = [];
      const c = new Checkpointer(db.connection, undefined, {
        warnAfterMs: 0,
        log: (m) => logs.push(m),
      });
      const other = await holdWriteTransaction(db);
      await db.connection.run("CREATE TABLE mine AS SELECT 1 AS x");
      const stop = startCheckpointRetry(c, "/nonexistent.wal", 10);
      c.dirty = true;
      await new Promise((resolve) => setTimeout(resolve, 100));
      expect(c.failing).toBe(true);
      expect(logs).toHaveLength(1);
      expect(logs[0]).toContain("other write transactions");
      await other.run("COMMIT");
      await new Promise((resolve) => setTimeout(resolve, 200));
      stop();
      expect(c.failing).toBe(false);
      expect(logs[1]).toContain("succeeding again");
      other.closeSync();
    });
  });

  test("rows answered with 200 survive kill -9 before their checkpoint", async () => {
    const dir = await mkdtemp(join(tmpdir(), "pa-checkpoint-kill-"));
    const path = join(dir, "collector.duckdb");
    const free = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => new Response() });
    const quackPort = free.port;
    await free.stop(true);
    const proc = Bun.spawn([process.execPath, join(import.meta.dir, "../src/main.ts")], {
      cwd: dir,
      env: {
        ...process.env,
        COLLECTOR_HTTP_HOST: "127.0.0.1",
        COLLECTOR_HTTP_PORT: "0",
        COLLECTOR_DUCKDB_PATH: path,
        COLLECTOR_QUACK_URI: `quack:127.0.0.1:${quackPort}`,
      },
      stdout: "pipe",
      stderr: "inherit",
    });
    try {
      let out = "";
      for await (const chunk of proc.stdout) {
        out += new TextDecoder().decode(chunk);
        if (/listening on \S+\n/.test(out)) break;
      }
      const url = /listening on (\S+)/.exec(out)![1];
      for (let i = 0; i < 5; i++) expect((await track(url, `m-${i}`)).status).toBe(200);
      proc.kill("SIGKILL");
      await proc.exited;
      expect(statSync(`${path}.wal`).size).toBeGreaterThan(0);
      const db = await openCollectorDb(path);
      const rows = await db.connection.runAndReadAll("SELECT count(*)::INTEGER AS n FROM events");
      expect(rows.getRowObjectsJS()[0]).toEqual({ n: 5 });
      await db.close();
    } finally {
      proc.kill("SIGKILL");
      await rm(dir, { recursive: true, force: true });
    }
  }, 20_000);
});

describe("while the database opens", () => {
  test("health answers, ingest is 503 with Retry-After, and the port is freed", async () => {
    const { startStartingHttp } = await import("../src/serve.ts");
    const starting = startStartingHttp("127.0.0.1", 0);
    const base = `http://127.0.0.1:${starting.port}`;
    const health = await fetch(`${base}/health`);
    expect(health.status).toBe(200);
    const ingest = await fetch(`${base}/v1/track`, { method: "POST", body: "{}" });
    expect(ingest.status).toBe(503);
    expect(ingest.headers.get("retry-after")).toBe("30");
    starting.stop();
    const again = Bun.serve({ hostname: "127.0.0.1", port: starting.port, fetch: () => new Response("x") });
    expect(again.port).toBe(starting.port);
    again.stop(true);
  });
});
