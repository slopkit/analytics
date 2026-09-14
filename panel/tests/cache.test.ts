import { describe, expect, test } from "bun:test";
import { shouldFetch } from "../src/cache";

test("client load gate is 32 MiB or 500k rows", () => {
  const ok = {
    name: "q",
    generation: 1,
    bytes: 33_554_432,
    rows: 500_000,
    path: "q.parquet",
  };
  expect(shouldFetch(ok, 33_554_432, 500_000)).toBe(true);
  expect(shouldFetch({ ...ok, bytes: 33_554_433 }, 33_554_432, 500_000)).toBe(false);
  expect(shouldFetch({ ...ok, rows: 500_001 }, 33_554_432, 500_000)).toBe(false);
});
