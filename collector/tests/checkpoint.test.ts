import { describe, expect, test } from "bun:test";
import { Checkpointer } from "../src/checkpoint";
import { startCollector, withTempDb } from "./helpers";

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
  test("logs the first failure, then each time the WAL doubles, then recovery", async () => {
    const logs: string[] = [];
    const fake = refusing();
    // This test file stands in for a WAL of a known size.
    const size = (await Bun.file(import.meta.path).arrayBuffer()).byteLength;
    const c = new Checkpointer(fake.connection, import.meta.path, Math.floor(size / 4), (m) =>
      logs.push(m),
    );
    expect(await c.run()).toBe("failed"); // first failure
    expect(await c.run()).toBe("failed"); // wal >= limit: still failing
    expect(await c.run()).toBe("failed"); // limit doubled past the size: quiet
    expect(logs).toHaveLength(2);
    expect(logs[0]).toContain("checkpoint failed");
    expect(logs[1]).toContain("still failing");
    fake.allow();
    expect(await c.run()).toBe("ok");
    expect(logs[2]).toBe("checkpoint: succeeding again");
  });

  test("an open write transaction elsewhere refuses CHECKPOINT", async () => {
    await withTempDb(async (db) => {
      const other = await holdWriteTransaction(db);
      await db.connection.run("CREATE TABLE mine AS SELECT 1 AS x");
      const logs: string[] = [];
      const c = new Checkpointer(db.connection, undefined, 1, (m) => logs.push(m));
      expect(await c.run()).toBe("failed");
      expect(logs[0]).toContain("other write transactions");
      await other.run("COMMIT");
      expect(await c.run()).toBe("ok");
      other.closeSync();
    });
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

describe("while the database opens", () => {
  test("health answers, ingest is 503 with Retry-After, and the port is freed", async () => {
    const { startStartingHttp } = await import("../src/serve");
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
