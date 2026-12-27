import { newMessageId, spanMessageId } from "./ids.ts";
import { fillAggregates, type MetricRow } from "./metrics_fill.ts";
import type { LogRow, SpanRow } from "./persist.ts";

function nanoToDate(n: unknown): Date {
  const v = Number(n);
  if (!Number.isFinite(v)) return new Date();
  return new Date(v / 1e6);
}

export function parseOtlpTraces(
  body: unknown,
  now: Date,
): { ok: true; rows: SpanRow[] } | { ok: false; status: 400 } {
  if (!body || typeof body !== "object") return { ok: false, status: 400 };
  const rows: SpanRow[] = [];
  const resources = (body as { resourceSpans?: unknown[] }).resourceSpans;
  if (!Array.isArray(resources)) return { ok: false, status: 400 };
  for (const rs of resources) {
    const scopes = (rs as { scopeSpans?: unknown[] }).scopeSpans ?? [];
    for (const ss of scopes) {
      const spans = (ss as { spans?: unknown[] }).spans ?? [];
      for (const span of spans) {
        const s = span as Record<string, unknown>;
        const traceId = String(s.traceId ?? "");
        const spanId = String(s.spanId ?? "");
        if (!traceId || !spanId) return { ok: false, status: 400 };
        rows.push({
          message_id: spanMessageId(traceId, spanId),
          trace_id: traceId,
          span_id: spanId,
          start_time: nanoToDate(s.startTimeUnixNano),
          end_time: s.endTimeUnixNano ? nanoToDate(s.endTimeUnixNano) : null,
          received_at: now,
          payload: span,
        });
      }
    }
  }
  return { ok: true, rows };
}

export function parseOtlpLogs(
  body: unknown,
  now: Date,
): { ok: true; rows: LogRow[] } | { ok: false; status: 400 } {
  if (!body || typeof body !== "object") return { ok: false, status: 400 };
  const rows: LogRow[] = [];
  const resources = (body as { resourceLogs?: unknown[] }).resourceLogs;
  if (!Array.isArray(resources)) return { ok: false, status: 400 };
  for (const rl of resources) {
    const scopes = (rl as { scopeLogs?: unknown[] }).scopeLogs ?? [];
    for (const sl of scopes) {
      const records = (sl as { logRecords?: unknown[] }).logRecords ?? [];
      for (const rec of records) {
        const r = rec as Record<string, unknown>;
        rows.push({
          message_id: r.messageId ? String(r.messageId) : newMessageId(),
          time: nanoToDate(r.timeUnixNano),
          received_at: now,
          payload: rec,
        });
      }
    }
  }
  return { ok: true, rows };
}

function pointValue(p: Record<string, unknown>): number | null {
  if (p.asDouble != null) return Number(p.asDouble);
  if (p.asInt != null) return Number(p.asInt);
  if (p.sum != null) return Number(p.sum);
  if (p.value != null) return Number(p.value);
  return null;
}

export function parseOtlpMetrics(
  body: unknown,
  now: Date,
  bounds: number[],
): { ok: true; rows: MetricRow[] } | { ok: false; status: 400 } {
  if (!body || typeof body !== "object") return { ok: false, status: 400 };
  const rows: MetricRow[] = [];
  const resources = (body as { resourceMetrics?: unknown[] }).resourceMetrics;
  if (!Array.isArray(resources)) return { ok: false, status: 400 };
  for (const rm of resources) {
    const scopes = (rm as { scopeMetrics?: unknown[] }).scopeMetrics ?? [];
    for (const sm of scopes) {
      const metrics = (sm as { metrics?: unknown[] }).metrics ?? [];
      for (const metric of metrics) {
        const m = metric as Record<string, unknown>;
        const name = String(m.name ?? "");
        if (!name) return { ok: false, status: 400 };
        const points =
          (m.gauge as { dataPoints?: unknown[] } | undefined)?.dataPoints ??
          (m.sum as { dataPoints?: unknown[] } | undefined)?.dataPoints ??
          (m.histogram as { dataPoints?: unknown[] } | undefined)?.dataPoints ??
          (m.summary as { dataPoints?: unknown[] } | undefined)?.dataPoints ??
          [];
        for (const point of points) {
          const p = point as Record<string, unknown>;
          const value = pointValue(p);
          if (value == null || !Number.isFinite(value)) continue;
          const buckets = Array.isArray(p.bucketCounts)
            ? {
                bounds: (p.explicitBounds as number[] | undefined) ?? [...bounds, null],
                counts: (p.bucketCounts as unknown[]).map((n) => Number(n)),
              }
            : undefined;
          const agg = fillAggregates({ value, buckets }, bounds);
          const attrs: Record<string, string> = {};
          for (const a of (p.attributes as Array<{ key: string; value?: Record<string, unknown> }> | undefined) ?? []) {
            const v = a.value ?? {};
            attrs[a.key] = String(
              v.stringValue ?? v.intValue ?? v.doubleValue ?? v.boolValue ?? "",
            );
          }
          rows.push({
            message_id: newMessageId(),
            name,
            type: m.gauge ? "gauge" : m.sum ? "sum" : m.histogram ? "histogram" : null,
            unit: m.unit == null ? null : String(m.unit),
            attributes: attrs,
            time: nanoToDate(p.timeUnixNano),
            received_at: now,
            value,
            ...agg,
          });
        }
      }
    }
  }
  return { ok: true, rows };
}
