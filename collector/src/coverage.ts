import type { DuckDBConnection } from "@duckdb/node-api";
import { newMessageId } from "./ids.ts";
import type { CoverageRow, ProfileRow } from "./persist.ts";

type Bad = { ok: false; error: string };

function toDate(v: unknown, fallback: Date): Date {
  if (v == null || v === "") return fallback;
  if (typeof v === "string" && /^\d{16,}$/.test(v)) return new Date(Number(v) / 1e6);
  if (typeof v === "number") return new Date(v > 1e14 ? v / 1e6 : v);
  const d = new Date(String(v));
  return Number.isNaN(d.getTime()) ? fallback : d;
}

function str(v: unknown): string | null {
  if (v == null || v === "") return null;
  return String(v);
}

function int(v: unknown): number | null {
  if (v == null || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? Math.trunc(n) : null;
}

/** Splits `hunt.scenario=a,hunt.step=1` into entries. */
export function parseRequestKey(key: string | null): Record<string, string> {
  const out: Record<string, string> = {};
  if (!key) return out;
  for (const part of key.split(",")) {
    const i = part.indexOf("=");
    if (i > 0) out[part.slice(0, i).trim()] = part.slice(i + 1).trim();
  }
  return out;
}

type FileRecord = {
  messageId?: unknown;
  time?: unknown;
  service?: unknown;
  traceId?: unknown;
  requestKey?: unknown;
  scenario?: unknown;
  step?: unknown;
  file?: unknown;
  granularity?: unknown;
  exact?: unknown;
  language?: unknown;
  functions?: unknown;
};

/** One file record (the S2 / native shape) becomes one row per function. */
export function coverageRows(rec: FileRecord, now: Date): CoverageRow[] | Bad {
  const file = str(rec.file);
  if (!file) return { ok: false, error: "coverage record needs file" };
  const requestKey = str(rec.requestKey);
  const fromKey = parseRequestKey(requestKey);
  const functions = Array.isArray(rec.functions) ? rec.functions : [];
  const base = {
    time: toDate(rec.time, now),
    received_at: now,
    service: str(rec.service),
    trace_id: str(rec.traceId),
    request_key: requestKey,
    scenario: str(rec.scenario) ?? fromKey["hunt.scenario"] ?? null,
    step: str(rec.step) ?? fromKey["hunt.step"] ?? null,
    file,
    granularity: str(rec.granularity) ?? (functions.length ? "function" : "script"),
    exact: rec.exact == null ? null : rec.exact === true || rec.exact === "true",
    language: str(rec.language),
  };
  const id = str(rec.messageId) ?? newMessageId();
  if (functions.length === 0) {
    return [
      { ...base, message_id: `${id}\u001f0`, function_name: null, line: null, col: null, end_line: null, end_col: null, count: null },
    ];
  }
  return functions.map((f, i) => {
    const fn = (f ?? {}) as Record<string, unknown>;
    return {
      ...base,
      message_id: `${id}\u001f${i}`,
      function_name: str(fn.name) ?? "(anonymous)",
      line: int(fn.line),
      col: int(fn.column),
      end_line: int(fn.endLine),
      end_col: int(fn.endColumn),
      count: int(fn.count),
    };
  });
}

export function parseNativeCoverage(
  body: unknown,
  now: Date,
): { ok: true; rows: CoverageRow[] } | Bad {
  const list = (body as { coverage?: unknown })?.coverage;
  if (!Array.isArray(list)) return { ok: false, error: "coverage required" };
  const rows: CoverageRow[] = [];
  for (const rec of list) {
    const r = coverageRows((rec ?? {}) as FileRecord, now);
    if ("ok" in r) return r;
    rows.push(...r);
  }
  return { ok: true, rows };
}

type OtlpAttr = { key?: string; value?: Record<string, unknown> };

function attrMap(attrs: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  if (!Array.isArray(attrs)) return out;
  for (const a of attrs as OtlpAttr[]) {
    if (!a?.key) continue;
    const v = a.value ?? {};
    out[a.key] = String(v.stringValue ?? v.intValue ?? v.doubleValue ?? v.boolValue ?? "");
  }
  return out;
}

/**
 * S2 sends Function Coverage as OTLP log records tagged
 * `stalker.signal=function_coverage`. Returns null for any other record.
 */
export function coverageFromLogRecord(
  rec: Record<string, unknown>,
  now: Date,
): CoverageRow[] | Bad | null {
  const attrs = attrMap(rec.attributes);
  if (attrs["stalker.signal"] !== "function_coverage") return null;
  let functions: unknown = [];
  const body = rec.body as { stringValue?: string } | undefined;
  if (typeof body?.stringValue === "string") {
    try {
      functions = (JSON.parse(body.stringValue) as { functions?: unknown }).functions ?? [];
    } catch {
      return { ok: false, error: "coverage body is not json" };
    }
  }
  return coverageRows(
    {
      messageId: rec.messageId,
      time: rec.timeUnixNano,
      service: attrs["service.name"],
      traceId: rec.traceId,
      requestKey: attrs["stalker.request_key"],
      scenario: attrs["hunt.scenario"],
      step: attrs["hunt.step"],
      file: attrs["code.filepath"],
      granularity: attrs["stalker.coverage.granularity"],
      exact: attrs["stalker.coverage.exact"],
      language: attrs["stalker.coverage.language"],
      functions,
    },
    now,
  );
}

export function parseProfiles(
  body: unknown,
  now: Date,
): { ok: true; rows: ProfileRow[] } | Bad {
  const list = (body as { profiles?: unknown })?.profiles;
  if (!Array.isArray(list)) return { ok: false, error: "profiles required" };
  const rows: ProfileRow[] = [];
  for (const rec of list) {
    const p = (rec ?? {}) as Record<string, unknown>;
    const samples = p.samples;
    if (!Array.isArray(samples)) return { ok: false, error: "profile needs samples" };
    const requestKey = str(p.requestKey);
    const fromKey = parseRequestKey(requestKey);
    const id = str(p.messageId) ?? newMessageId();
    samples.forEach((s, i) => {
      const sample = (s ?? {}) as Record<string, unknown>;
      const frames = Array.isArray(sample.frames) ? sample.frames.map(String) : [];
      rows.push({
        message_id: `${id}\u001f${i}`,
        profile_id: id,
        time: toDate(p.time, now),
        received_at: now,
        service: str(p.service),
        trace_id: str(sample.traceId) ?? str(p.traceId),
        request_key: requestKey,
        scenario: str(p.scenario) ?? fromKey["hunt.scenario"] ?? null,
        step: str(p.step) ?? fromKey["hunt.step"] ?? null,
        sample_type: str(p.sampleType) ?? "cpu",
        unit: str(p.unit) ?? "nanoseconds",
        period: int(p.period),
        frames,
        value: int(sample.value) ?? 1,
      });
    });
  }
  return { ok: true, rows };
}

export type CoverageFilter = {
  traceId?: string | null;
  requestKey?: string | null;
  scenario?: string | null;
  step?: string | null;
  service?: string | null;
  file?: string | null;
};

export type CoverageFile = {
  service: string | null;
  file: string;
  granularity: string | null;
  functions: Array<{
    name: string;
    line: number | null;
    column: number | null;
    endLine: number | null;
    endColumn: number | null;
    count: number;
  }>;
};

/** Executed functions for a filter, counts summed across deltas, grouped by file. */
export async function queryCoverage(
  connection: DuckDBConnection,
  instance: string,
  f: CoverageFilter,
): Promise<CoverageFile[]> {
  const where = ["instance = $1"];
  const params: string[] = [instance];
  const add = (col: string, v: string | null | undefined) => {
    if (!v) return;
    params.push(v);
    where.push(`${col} = $${params.length}`);
  };
  add("trace_id", f.traceId);
  add("request_key", f.requestKey);
  add("scenario", f.scenario);
  add("step", f.step);
  add("service", f.service);
  add("file", f.file);
  const stmt = await connection.prepare(`
    SELECT service, file, granularity, function_name, line, col, end_line, end_col,
           CAST(sum(count) AS DOUBLE) AS count
    FROM function_coverage
    WHERE ${where.join(" AND ")}
    GROUP BY ALL
    ORDER BY service, file, line, col, function_name
  `);
  params.forEach((p, i) => stmt.bindVarchar(i + 1, p));
  const rows = (await stmt.runAndReadAll()).getRowObjectsJS() as Array<Record<string, unknown>>;
  const files = new Map<string, CoverageFile>();
  for (const r of rows) {
    const key = `${r.service}\u001f${r.file}`;
    let entry = files.get(key);
    if (!entry) {
      entry = {
        service: (r.service as string | null) ?? null,
        file: r.file as string,
        granularity: (r.granularity as string | null) ?? null,
        functions: [],
      };
      files.set(key, entry);
    }
    if (r.function_name == null) continue;
    const n = (v: unknown) => (v == null ? null : Number(v));
    entry.functions.push({
      name: r.function_name as string,
      line: n(r.line),
      column: n(r.col),
      endLine: n(r.end_line),
      endColumn: n(r.end_col),
      count: Number(r.count ?? 0),
    });
  }
  return [...files.values()];
}
