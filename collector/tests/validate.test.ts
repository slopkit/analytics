import { describe, expect, test } from "bun:test";
import { parseEvent, validateBodySize } from "../src/validate.ts";

describe("parseEvent", () => {
  const now = new Date("2026-09-13T20:00:00.000Z");

  test("requires userId or anonymousId", () => {
    const r = parseEvent({ type: "track", event: "Signed Up" }, now);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.status).toBe(400);
  });

  test("track requires event", () => {
    const r = parseEvent({ type: "track", userId: "u1" }, now);
    expect(r.ok).toBe(false);
  });

  test("assigns messageId and received_at", () => {
    const r = parseEvent({ type: "track", event: "Signed Up", userId: "u1" }, now);
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.row.message_id.length).toBeGreaterThan(0);
      expect(r.row.received_at).toEqual(now);
      expect(r.row.event).toBe("Signed Up");
    }
  });

  test("rejects unknown type", () => {
    const r = parseEvent({ type: "explode", userId: "u1" }, now);
    expect(r.ok).toBe(false);
  });

  test("batch limit is 4 MiB, others 32 KiB", () => {
    expect(validateBodySize(32768, "/v1/track")).toBe("ok");
    expect(validateBodySize(32769, "/v1/track")).toBe("too_large");
    expect(validateBodySize(4194304, "/v1/batch")).toBe("ok");
    expect(validateBodySize(4194305, "/v1/batch")).toBe("too_large");
  });
});
