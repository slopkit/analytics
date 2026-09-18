import { describe, expect, test } from "bun:test";
import { isStaleDuckdbLock } from "../src/db";

describe("stale panel DuckDB lock", () => {
  test("recognizes a leftover PID 0 lock from a previous pod", () => {
    expect(
      isStaleDuckdbLock(
        'IO Error: Could not set lock on file "/data/panel.duckdb": Conflicting lock is held in PID 0.',
      ),
    ).toBe(true);
    expect(isStaleDuckdbLock("IO Error: Could not set lock on file")).toBe(false);
  });
});
