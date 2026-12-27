import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openCollectorDb } from "../../collector/src/db.ts";
import { ensureInstanceSchema } from "../../collector/src/schemas.ts";
import { bindInstanceCatalog, openPanelDb } from "../src/db.ts";

test("USE instance.collector makes FROM events the roast slice", async () => {
  const dir = await mkdtemp(join(tmpdir(), "pa-bind-"));
  const col = await openCollectorDb(join(dir, "c.duckdb"));
  await col.connection.run(
    `INSERT INTO events (message_id, type, event, user_id, timestamp, received_at, properties, traits, context, instance)
     VALUES
       ('a', 'track', 'A', 'u', now(), now(), '{}'::JSON::VARIANT, '{}'::JSON::VARIANT, '{}'::JSON::VARIANT, 'roast'),
       ('b', 'track', 'B', 'u', now(), now(), '{}'::JSON::VARIANT, '{}'::JSON::VARIANT, '{}'::JSON::VARIANT, 'hurl')`,
  );
  await ensureInstanceSchema(col.connection, "roast");
  const panel = await openPanelDb(join(dir, "p.duckdb"));
  await bindInstanceCatalog(panel.connection, "roast", {
    quackUri: "quack:localhost",
    token: "panel-token",
    filePath: join(dir, "c.duckdb"),
  });
  const q = await panel.connection.runAndReadAll(`SELECT event FROM events ORDER BY event`);
  expect(q.getRowObjectsJS().map((r) => r.event)).toEqual(["A"]);
  await panel.close();
  await col.close();
  await rm(dir, { recursive: true, force: true });
});
