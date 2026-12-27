import { describe, expect, test } from "bun:test";
import type { DuckDBConnection } from "@duckdb/node-api";
import { attachCollector, quackUriWithToken } from "../src/db.ts";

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
      "ATTACH 'quack:collector?token=tok_roast' AS _src (TOKEN 'tok_roast', READ_ONLY, DISABLE_SSL true)",
    ]);
  });

  test("keeps retrying a remote attach after the collector recreate window", async () => {
    let attempts = 0;
    const connection = {
      async run(sql: string) {
        if (sql.startsWith("LOAD") || sql.startsWith("INSTALL")) return;
        attempts += 1;
        throw new Error("Could not connect to server");
      },
    } as unknown as DuckDBConnection;
    const result = await attachCollector(connection, {
      quackUri: "quack:collector",
      token: "tok_root",
      attachDelayMs: 0,
    }).catch((err: Error) => err);
    expect(attempts).toBe(90);
    expect(String(result)).toContain("quack attach failed");
  });

  test("retries a remote attach while the collector is down", async () => {
    let attempts = 0;
    const connection = {
      async run(sql: string) {
        if (sql.startsWith("LOAD") || sql.startsWith("INSTALL")) return;
        attempts += 1;
        if (attempts < 3) throw new Error("Could not connect to server");
      },
    } as unknown as DuckDBConnection;

    await attachCollector(connection, {
      quackUri: "quack:collector",
      token: "tok_root",
      attachAttempts: 5,
      attachDelayMs: 0,
    });

    expect(attempts).toBe(3);
  });

  test("does not disable SSL for a loopback Quack host", async () => {
    const statements: string[] = [];
    const connection = {
      async run(sql: string) {
        statements.push(sql);
      },
    } as unknown as DuckDBConnection;

    await attachCollector(connection, {
      quackUri: "quack:127.0.0.1:9494",
      token: "tok_root",
    });

    expect(statements.at(-1)).toBe(
      "ATTACH 'quack:127.0.0.1:9494?token=tok_root' AS _src (TOKEN 'tok_root', READ_ONLY)",
    );
  });
});
