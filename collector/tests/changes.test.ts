import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ChangeLog, type ChangeEvent } from "../src/changes.ts";
import { openCollectorDb } from "../src/db.ts";
import { startCollector } from "./helpers.ts";

test("change sequence persists and subscribers see only their instance", async () => {
  const dir = await mkdtemp(join(tmpdir(), "pa-changes-"));
  const db = await openCollectorDb(join(dir, "collector.duckdb"));
  try {
    const changes = new ChangeLog(db.connection);
    const seen: ChangeEvent[] = [];
    const off = changes.subscribe("slopkit", 0, (event) => seen.push(event));

    const first = await changes.record("slopkit", ["events"]);
    const second = await changes.record("slopkit", ["metrics", "metrics"]);
    const other = await changes.record("other", ["events"]);

    expect(first).toEqual({ instance: "slopkit", tables: ["events"], seq: 1 });
    expect(second).toEqual({ instance: "slopkit", tables: ["metrics"], seq: 2 });
    expect(other.seq).toBe(1);
    expect(seen.map((event) => event.seq)).toEqual([1, 2]);

    off();
    const third = await changes.record("slopkit", ["events"]);
    expect(third.seq).toBe(3);
    expect(seen).toHaveLength(2);

    const replayed: ChangeEvent[] = [];
    changes.subscribe("slopkit", 1, (event) => replayed.push(event));
    expect(replayed.map((event) => event.seq)).toEqual([2, 3]);

    const root: ChangeEvent[] = [];
    changes.subscribe("root", 0, (event) => root.push(event));
    expect(root.map((event) => event.instance)).toEqual(["slopkit", "slopkit", "other", "slopkit"]);

    // A fresh ChangeLog over the same file continues the persisted sequence.
    const reopened = new ChangeLog(db.connection);
    expect((await reopened.record("slopkit", ["events"])).seq).toBe(4);
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("GET /ws/events streams a committed insert", async () => {
  await startCollector(
    {
      COLLECTOR_INSTANCE: "slopkit",
      COLLECTOR_WRITE_KEYS: "slopkit:sk_slopkit",
      COLLECTOR_QUACK_TOKENS: "slopkit:tok_slopkit",
      COLLECTOR_QUACK_PROXY: "0",
    },
    async ({ url }) => {
      const unauthorized = await fetch(`${url}/ws/events`);
      expect(unauthorized.status).toBe(401);

      const ac = new AbortController();
      const stream = await fetch(`${url}/ws/events`, {
        headers: { authorization: "Bearer tok_slopkit" },
        signal: ac.signal,
      });
      expect(stream.status).toBe(200);
      expect(stream.headers.get("content-type")).toContain("text/event-stream");
      const reader = stream.body!.getReader();
      const decoder = new TextDecoder();
      let text = "";

      const posted = await fetch(`${url}/v1/track`, {
        method: "POST",
        headers: {
          authorization: `Basic ${Buffer.from("sk_slopkit:").toString("base64")}`,
          "content-type": "application/json",
        },
        body: JSON.stringify({
          type: "track",
          event: "Test",
          anonymousId: "anon",
          messageId: "m-sse",
          timestamp: new Date().toISOString(),
        }),
      });
      expect(posted.status).toBe(200);

      const deadline = Date.now() + 3_000;
      while (!text.includes("data:") && Date.now() < deadline) {
        const { value, done } = await reader.read();
        if (done) break;
        text += decoder.decode(value, { stream: true });
      }
      await reader.cancel();
      ac.abort();

      const frame = text
        .split("\n\n")
        .find((part) => part.includes("data:"));
      expect(frame).toBeTruthy();
      const data = frame!.split("\n").find((line) => line.startsWith("data:"));
      expect(JSON.parse(data!.slice("data:".length))).toEqual({
        instance: "slopkit",
        tables: ["events"],
        seq: 1,
      });
    },
  );
});

test("GET /ws/events replays the retained backlog for Last-Event-ID", async () => {
  await startCollector(
    {
      COLLECTOR_INSTANCE: "slopkit",
      COLLECTOR_WRITE_KEYS: "slopkit:sk_slopkit",
      COLLECTOR_QUACK_TOKENS: "slopkit:tok_slopkit",
      COLLECTOR_QUACK_PROXY: "0",
    },
    async ({ url }) => {
      await fetch(`${url}/v1/track`, {
        method: "POST",
        headers: {
          authorization: `Basic ${Buffer.from("sk_slopkit:").toString("base64")}`,
          "content-type": "application/json",
        },
        body: JSON.stringify({
          type: "track",
          event: "Before",
          anonymousId: "anon",
          messageId: "m-before",
          timestamp: new Date().toISOString(),
        }),
      });

      const ac = new AbortController();
      const stream = await fetch(`${url}/ws/events`, {
        headers: {
          authorization: "Bearer tok_slopkit",
          "last-event-id": "0",
        },
        signal: ac.signal,
      });
      const reader = stream.body!.getReader();
      const decoder = new TextDecoder();
      let text = "";
      const deadline = Date.now() + 3_000;
      while (!text.includes("data:") && Date.now() < deadline) {
        const { value, done } = await reader.read();
        if (done) break;
        text += decoder.decode(value, { stream: true });
      }
      await reader.cancel();
      ac.abort();
      expect(text).toContain('"seq":1');
      expect(text).toContain('"instance":"slopkit"');
    },
  );
});
