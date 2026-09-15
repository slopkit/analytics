import { describe, expect, test } from "bun:test";
import type { DuckDBConnection } from "@duckdb/node-api";
import { attachCollector, quackUriWithToken } from "../src/db";

describe("quackUriWithToken", () => {
  test("adds an encoded token query parameter", () => {
    expect(quackUriWithToken("quack:collector", "tok roast/+")).toBe(
      "quack:collector?token=tok%20roast%2F%2B",
    );
  });

  test("preserves an existing query", () => {
    expect(quackUriWithToken("quack:collector?mode=ro", "tok_roast")).toBe(
      "quack:collector?mode=ro&token=tok_roast",
    );
  });

  test("uses the tokenized URI in ATTACH", async () => {
    const statements: string[] = [];
    const connection = {
      async run(sql: string) {
        statements.push(sql);
      },
    } as unknown as DuckDBConnection;

    await attachCollector(connection, {
      quackUri: "quack:collector",
      token: "tok_roast",
    });

    expect(statements).toEqual([
      "LOAD quack",
      "ATTACH 'quack:collector?token=tok_roast' AS _src (TOKEN 'tok_roast', READ_ONLY)",
    ]);
  });
});
