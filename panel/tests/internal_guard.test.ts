import { describe, expect, test } from "bun:test";
import { internalRequestAuthorized, isInternalPath } from "../src/internal_guard.ts";

function request(path: string, token?: string): Request {
  const headers = token === undefined ? undefined : { "X-Internal-Token": token };
  return new Request(`http://panel.test${path}`, { method: "POST", headers });
}

describe("isInternalPath", () => {
  test("matches the /internal prefix and its routes", () => {
    expect(isInternalPath("/internal")).toBe(true);
    expect(isInternalPath("/internal/notify")).toBe(true);
    expect(isInternalPath("/internal/repo-pull")).toBe(true);
    expect(isInternalPath("/internal/anything/deeper")).toBe(true);
  });

  test("does not match lookalike paths", () => {
    expect(isInternalPath("/internalish")).toBe(false);
    expect(isInternalPath("/health")).toBe(false);
    expect(isInternalPath("/api/internal")).toBe(false);
    expect(isInternalPath("/")).toBe(false);
  });
});

describe("internalRequestAuthorized", () => {
  const secret = "correct horse battery staple";

  test("accepts the configured token", () => {
    expect(internalRequestAuthorized(request("/internal/notify", secret), secret)).toBe(true);
  });

  test("rejects missing, empty, wrong, and wrong-length tokens", () => {
    for (const token of [
      undefined,
      "",
      "wrong",
      secret.slice(0, -1),
      `${secret}x`,
      secret.replace(" ", "  "),
      "Correct horse battery staple",
      `Bearer ${secret}`,
    ]) {
      expect(internalRequestAuthorized(request("/internal/notify", token), secret)).toBe(false);
    }
  });

  test("fails closed when the configured token is unset or empty", () => {
    expect(internalRequestAuthorized(request("/internal/notify", ""), "")).toBe(false);
    expect(internalRequestAuthorized(request("/internal/notify", "anything"), "")).toBe(false);
    expect(internalRequestAuthorized(request("/internal/notify"), "")).toBe(false);
  });
});
