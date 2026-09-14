import { describe, expect, test } from "bun:test";
import { applyOptOut } from "../src/db";
import { relayOnce } from "../src/relay";
import { startCollector } from "./helpers";

test("relay posts pending rows and marks them sent", async () => {
  const calls: string[] = [];
  await startCollector({}, async ({ url, db }) => {
    await fetch(`${url}/v1/track`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        type: "track",
        event: "Signed Up",
        userId: "u1",
        messageId: "relay-1",
      }),
    });
    const posted = await relayOnce({
      connection: db.connection,
      upstreamUrl: "https://global.example",
      writeKey: "wk",
      optOut: false,
      fetchImpl: async (input) => {
        calls.push(String(input));
        return new Response(null, { status: 200 });
      },
    });
    expect(posted.posted).toBe(1);
    expect(calls[0]).toBe("https://global.example/v1/batch");
    const q = await db.connection.runAndReadAll(
      `SELECT relay_state FROM relay_outbox WHERE message_id = 'relay-1'`,
    );
    expect((q.getRowObjectsJS()[0] as { relay_state: string }).relay_state).toBe("sent");
  });
});

test("opt-out skips the loop", async () => {
  await startCollector({ COLLECTOR_OPT_OUT: "1" }, async ({ db }) => {
    await applyOptOut(db.connection, true);
    const posted = await relayOnce({
      connection: db.connection,
      upstreamUrl: "https://global.example",
      writeKey: "wk",
      optOut: true,
      fetchImpl: async () => {
        throw new Error("should not fetch");
      },
    });
    expect(posted.posted).toBe(0);
  });
});
