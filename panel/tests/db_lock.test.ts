import { describe, expect, test } from "bun:test";
import { isStaleDuckdbLock, withPanelLock, type PanelDb } from "../src/db.ts";

describe("panel DuckDB statement lock", () => {
  test("runs one statement at a time on the shared connection", async () => {
    const db = {} as PanelDb;
    let active = 0;
    let peak = 0;
    const task = async () => {
      active += 1;
      peak = Math.max(peak, active);
      await new Promise((resolve) => setTimeout(resolve, 5));
      active -= 1;
    };
    await Promise.all([
      withPanelLock(db, task),
      withPanelLock(db, task),
      withPanelLock(db, task),
    ]);
    expect(peak).toBe(1);
  });

  test("a failed statement does not block the next one", async () => {
    const db = {} as PanelDb;
    await expect(withPanelLock(db, async () => Promise.reject(new Error("boom")))).rejects.toThrow("boom");
    expect(await withPanelLock(db, async () => "ok")).toBe("ok");
  });
});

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
