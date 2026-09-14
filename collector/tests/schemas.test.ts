import { expect, test } from "bun:test";
import { withTempDb } from "./helpers";
import { ensureInstanceSchema } from "../src/schemas";

test("roast views filter; root views do not", async () => {
  await withTempDb(async (db) => {
    await db.connection.run(
      `INSERT INTO events (message_id, type, event, user_id, timestamp, received_at, properties, traits, context, instance)
       VALUES
         ('a', 'track', 'A', 'u', now(), now(), '{}'::JSON::VARIANT, '{}'::JSON::VARIANT, '{}'::JSON::VARIANT, 'roast'),
         ('b', 'track', 'B', 'u', now(), now(), '{}'::JSON::VARIANT, '{}'::JSON::VARIANT, '{}'::JSON::VARIANT, 'hurl')`,
    );
    await ensureInstanceSchema(db.connection, "roast");
    await ensureInstanceSchema(db.connection, "root");
    const roast = await db.connection.runAndReadAll(
      `SELECT event FROM roast.events ORDER BY event`,
    );
    expect(roast.getRowObjectsJS().map((r) => r.event)).toEqual(["A"]);
    const root = await db.connection.runAndReadAll(
      `SELECT event FROM root.events ORDER BY event`,
    );
    expect(root.getRowObjectsJS().map((r) => r.event)).toEqual(["A", "B"]);
  });
});
