import { newMessageId } from "./ids.ts";
import type { ProfileRow } from "./persist.ts";

type Bad = { ok: false; error: string };
type Json = Record<string, unknown>;

/**
 * Adapter from the OTLP profiles signal (`opentelemetry.proto.profiles.v1development`,
 * JSON encoding, as sent by the Collector's `otlphttp` exporter with `encoding: json`
 * to `<endpoint>/v1development/profiles`) to `profile_samples` rows.
 *
 * The signal is dictionary based: every Profile's samples point into tables shared by
 * the whole request (`dictionary.stackTable`, `locationTable`, `functionTable`,
 * `mappingTable`, `linkTable`, `attributeTable`, `stringTable`).
 */

const obj = (v: unknown): Json => (v && typeof v === "object" && !Array.isArray(v) ? (v as Json) : {});
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const num = (v: unknown): number => {
  const n = Number(v ?? 0);
  return Number.isFinite(n) ? n : 0;
};

function toDate(v: unknown, fallback: Date): Date {
  const n = num(v);
  if (n <= 0) return fallback;
  // OTLP time is unix nanoseconds, a string in JSON because it does not fit a double.
  return new Date(Number(BigInt(String(v)) / 1_000_000n));
}

function attrValue(v: unknown): string | null {
  const o = obj(v);
  const x = o.stringValue ?? o.intValue ?? o.doubleValue ?? o.boolValue;
  return x === undefined || x === null || x === "" ? null : String(x);
}

/**
 * Resource attributes. The Collector's JSON marshaler (v0.166) writes them in the
 * dictionary form (`keyStrindex`, `stringValueStrindex`) next to the plain one
 * (`key`, `stringValue`); accept both.
 */
function resourceAttrs(list: unknown, strings: string[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const a of arr(list)) {
    const kv = obj(a);
    const key = typeof kv.key === "string" ? kv.key : kv.keyStrindex !== undefined ? strings[num(kv.keyStrindex)] : undefined;
    const value = obj(kv.value);
    const v = value.stringValueStrindex !== undefined ? strings[num(value.stringValueStrindex)] ?? null : attrValue(value);
    if (key && v) out[key] = v;
  }
  return out;
}

const ZERO_ID = /^0*$/;
const idOrNull = (v: unknown): string | null =>
  typeof v === "string" && !ZERO_ID.test(v) ? v : null;

/** Service for a sample: the first of these resource attributes that is set. */
function serviceOf(resource: Record<string, string>): string | null {
  for (const k of ["service.name", "k8s.deployment.name", "k8s.statefulset.name", "k8s.daemonset.name", "process.executable.name", "container.id"]) {
    if (resource[k]) return resource[k]!;
  }
  return null;
}

const baseName = (path: string): string => path.slice(path.lastIndexOf("/") + 1);

export function parseOtlpProfiles(
  body: unknown,
  now: Date,
): { ok: true; rows: ProfileRow[] } | Bad {
  const root = obj(body);
  if (!Array.isArray(root.resourceProfiles)) return { ok: false, error: "resourceProfiles required" };
  const dict = obj(root.dictionary);
  const strings = arr(dict.stringTable).map(String);
  const str = (i: unknown): string => strings[num(i)] ?? "";
  const attrTable = arr(dict.attributeTable).map((e) => {
    const kv = obj(e);
    return { key: str(kv.keyStrindex), value: attrValue(kv.value) };
  });
  const attrsOf = (indices: unknown): Record<string, string> => {
    const out: Record<string, string> = {};
    for (const i of arr(indices)) {
      const a = attrTable[num(i)];
      if (a && a.key && a.value !== null) out[a.key] = a.value;
    }
    return out;
  };
  const functions = arr(dict.functionTable).map((f) => str(obj(f).nameStrindex));
  const mappings = arr(dict.mappingTable).map((m) => str(obj(m).filenameStrindex));
  const links = arr(dict.linkTable).map((l) => idOrNull(obj(l).traceId));
  const locations = arr(dict.locationTable);
  const stacks = arr(dict.stackTable).map((s) => arr(obj(s).locationIndices).map(num));

  // One list of frame names per location, leaf first (a location with inlined lines
  // yields one frame per line). Native frames carry no symbol: the profiler sends the
  // mapped file and an address, so they become `file+0xaddr`.
  const frameCache = new Map<number, string[]>();
  const framesOfLocation = (index: number): string[] => {
    const hit = frameCache.get(index);
    if (hit) return hit;
    const loc = obj(locations[index]);
    const named = arr(loc.lines)
      .map((l) => functions[num(obj(l).functionIndex)] ?? "")
      .filter((n) => n !== "");
    let out = named;
    if (out.length === 0) {
      const file = mappings[num(loc.mappingIndex)] ?? "";
      const addr = `0x${BigInt(String(loc.address ?? 0)).toString(16)}`;
      out = [file ? `${baseName(file)}+${addr}` : addr];
    }
    frameCache.set(index, out);
    return out;
  };

  const rows: ProfileRow[] = [];
  for (const rp of arr(root.resourceProfiles)) {
    const resource = resourceAttrs(obj(obj(rp).resource).attributes, strings);
    const service = serviceOf(resource);
    for (const sp of arr(obj(rp).scopeProfiles)) {
      for (const p of arr(obj(sp).profiles)) {
        const profile = obj(p);
        const profileId = idOrNull(profile.profileId) ?? newMessageId();
        const sampleType = obj(profile.sampleType);
        const type = str(sampleType.typeStrindex) || "samples";
        const unit = str(sampleType.unitStrindex) || "count";
        const time = toDate(profile.timeUnixNano, now);
        const period = num(profile.period) > 0 ? Math.trunc(num(profile.period)) : null;

        // Samples that differ only by thread, CPU or timestamps share a stack: sum them
        // so the table keeps one row per distinct (stack, trace, request key).
        const merged = new Map<string, { stack: number; traceId: string | null; scenario: string | null; step: string | null; value: number }>();
        for (const s of arr(profile.samples)) {
          const sample = obj(s);
          const values = arr(sample.values);
          // On-CPU samples carry only timestamps (one per sample); off-CPU carry a value.
          const value = values.length > 0 ? num(values[0]) : arr(sample.timestampsUnixNano).length || 1;
          const link = sample.linkIndex === undefined ? 0 : num(sample.linkIndex);
          const traceId = links[link] ?? null;
          const attrs = { ...resource, ...attrsOf(sample.attributeIndices) };
          const scenario = attrs["hunt.scenario"] ?? null;
          const step = attrs["hunt.step"] ?? null;
          const stack = num(sample.stackIndex);
          const key = `${stack}\u001f${traceId}\u001f${scenario}\u001f${step}`;
          const cur = merged.get(key);
          if (cur) cur.value += value;
          else merged.set(key, { stack, traceId, scenario, step, value });
        }
        let i = 0;
        for (const m of merged.values()) {
          const frames = (stacks[m.stack] ?? []).flatMap(framesOfLocation);
          const requestKey =
            m.scenario || m.step
              ? [m.scenario && `hunt.scenario=${m.scenario}`, m.step && `hunt.step=${m.step}`].filter(Boolean).join(",")
              : null;
          rows.push({
            message_id: `${profileId}\u001f${i++}`,
            profile_id: profileId,
            time,
            received_at: now,
            service,
            trace_id: m.traceId,
            request_key: requestKey,
            scenario: m.scenario,
            step: m.step,
            sample_type: type === "samples" && unit === "count" ? "cpu" : type,
            unit,
            period,
            frames,
            value: m.value,
          });
        }
      }
    }
  }
  return { ok: true, rows };
}
