import { describe, expect, test } from "bun:test";
import { LOCAL_COLLECTOR } from "../src/index";

describe("LOCAL_COLLECTOR", () => {
  test("is the laptop collector origin", () => {
    expect(LOCAL_COLLECTOR).toBe("http://127.0.0.1:7410");
  });
});
