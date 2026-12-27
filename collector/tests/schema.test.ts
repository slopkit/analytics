import { describe, expect, test } from "bun:test";
import { withTempDb } from "./helpers.ts";

describe("collector schema", () => {
  test("semi-structured columns are VARIANT", async () => {
    await withTempDb(async (db) => {
      const cols = await db.connection.runAndReadAll(`
        SELECT table_name, column_name, data_type
        FROM information_schema.columns
        WHERE table_name IN ('events', 'metrics', 'otel_spans', 'otel_logs', 'relay_outbox')
          AND column_name IN ('properties', 'traits', 'context', 'attributes', 'buckets', 'body', 'payload')
        ORDER BY table_name, column_name
      `);
      const rows = cols.getRowObjectsJS() as Array<{
        table_name: string;
        column_name: string;
        data_type: string;
      }>;
      expect(rows.length).toBe(8);
      for (const row of rows) {
        expect(row.data_type.toUpperCase()).toBe("VARIANT");
      }
    });
  });
});
