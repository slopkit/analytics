import { DEFAULT_HISTOGRAM_BOUNDS } from "./config.ts";
import { newMessageId } from "./ids.ts";

export { DEFAULT_HISTOGRAM_BOUNDS };

export type BucketShape = {
  bounds: Array<number | null>;
  counts: number[];
};

export type MetricAggregates = {
  count: bigint;
  sum: number;
  min: number;
  max: number;
  buckets: BucketShape;
};

export type MetricRow = {
  message_id: string;
  name: string;
  type: string | null;
  unit: string | null;
  attributes: unknown;
  time: Date;
  received_at: Date;
  value: number;
  count: bigint;
  sum: number;
  min: number;
  max: number;
  buckets: BucketShape;
};

function defaultBuckets(value: number, bounds: number[]): BucketShape {
  const storedBounds = [...bounds, null];
  const counts = storedBounds.map(() => 0);
  let idx = bounds.length;
  for (let i = 0; i < bounds.length; i++) {
    if (value <= bounds[i]!) {
      idx = i;
      break;
    }
  }
  counts[idx] = 1;
  return { bounds: storedBounds, counts };
}

export function fillAggregates(
  input: {
    value: number;
    count?: number | bigint;
    sum?: number;
    min?: number;
    max?: number;
    buckets?: BucketShape;
  },
  bounds: number[],
): MetricAggregates {
  return {
    count: input.count != null ? BigInt(input.count) : 1n,
    sum: input.sum ?? input.value,
    min: input.min ?? input.value,
    max: input.max ?? input.value,
    buckets: input.buckets ?? defaultBuckets(input.value, bounds),
  };
}

export function parseThinMetrics(
  body: unknown,
  now: Date,
  bounds: number[],
):
  | { ok: true; rows: MetricRow[] }
  | { ok: false; status: 400 | 413; error: string } {
  if (!body || typeof body !== "object") {
    return { ok: false, status: 400, error: "body must be an object" };
  }
  const o = body as Record<string, unknown>;
  if (!Array.isArray(o.metrics)) {
    return { ok: false, status: 400, error: "metrics array required" };
  }
  const rows: MetricRow[] = [];
  for (const item of o.metrics) {
    if (!item || typeof item !== "object") {
      return { ok: false, status: 400, error: "metric must be an object" };
    }
    const m = item as Record<string, unknown>;
    if (m.name == null || m.name === "") {
      return { ok: false, status: 400, error: "name required" };
    }
    const value = Number(m.value);
    if (!Number.isFinite(value)) {
      return { ok: false, status: 400, error: "value required" };
    }
    const agg = fillAggregates(
      {
        value,
        count: m.count as number | undefined,
        sum: m.sum as number | undefined,
        min: m.min as number | undefined,
        max: m.max as number | undefined,
        buckets: m.buckets as BucketShape | undefined,
      },
      bounds,
    );
    const time = m.time ? new Date(String(m.time)) : now;
    if (Number.isNaN(time.getTime())) {
      return { ok: false, status: 400, error: "invalid time" };
    }
    rows.push({
      message_id: m.messageId ? String(m.messageId) : newMessageId(),
      name: String(m.name),
      type: m.type == null ? null : String(m.type),
      unit: m.unit == null ? null : String(m.unit),
      attributes: m.attributes ?? {},
      time,
      received_at: now,
      value,
      ...agg,
    });
  }
  return { ok: true, rows };
}
