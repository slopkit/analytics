import { newMessageId } from "./ids";

const EVENT_TYPES = new Set([
  "track",
  "identify",
  "page",
  "screen",
  "group",
  "alias",
]);

export type EventRow = {
  message_id: string;
  type: string;
  event: string | null;
  user_id: string | null;
  anonymous_id: string | null;
  timestamp: Date;
  received_at: Date;
  properties: unknown;
  traits: unknown;
  context: unknown;
};

export function validateBodySize(
  bytes: number,
  route: string,
): "ok" | "too_large" {
  const limit = route === "/v1/batch" ? 4_194_304 : 32_768;
  return bytes > limit ? "too_large" : "ok";
}

export function validateWriteKey(
  header: string | null,
  writeKey: string | null,
): "ok" | "unauthorized" {
  if (!writeKey) return "ok";
  if (!header?.startsWith("Basic ")) return "unauthorized";
  const decoded = Buffer.from(header.slice(6), "base64").toString("utf8");
  const key = decoded.endsWith(":") ? decoded.slice(0, -1) : decoded.split(":")[0];
  return key === writeKey ? "ok" : "unauthorized";
}

export function parseEvent(
  body: unknown,
  now: Date,
  defaultType?: string,
): { ok: true; row: EventRow } | { ok: false; status: 400; error: string } {
  if (!body || typeof body !== "object") {
    return { ok: false, status: 400, error: "body must be an object" };
  }
  const o = body as Record<string, unknown>;
  const type = String(o.type ?? defaultType ?? "");
  if (!EVENT_TYPES.has(type)) {
    return { ok: false, status: 400, error: "unknown type" };
  }
  const user_id = o.userId == null ? null : String(o.userId);
  const anonymous_id = o.anonymousId == null ? null : String(o.anonymousId);
  if (!user_id && !anonymous_id) {
    return { ok: false, status: 400, error: "userId or anonymousId required" };
  }
  if (type === "track" && (o.event == null || String(o.event) === "")) {
    return { ok: false, status: 400, error: "event required" };
  }
  const timestamp = o.timestamp ? new Date(String(o.timestamp)) : now;
  if (Number.isNaN(timestamp.getTime())) {
    return { ok: false, status: 400, error: "invalid timestamp" };
  }
  return {
    ok: true,
    row: {
      message_id: o.messageId ? String(o.messageId) : newMessageId(),
      type,
      event: o.event == null ? null : String(o.event),
      user_id,
      anonymous_id,
      timestamp,
      received_at: now,
      properties: o.properties ?? {},
      traits: o.traits ?? {},
      context: o.context ?? {},
    },
  };
}
