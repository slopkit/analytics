import { describe, expect, test } from "bun:test";
import { parseOtlpProfiles } from "../src/otlp_profiles.ts";
import { validateBodySize } from "../src/validate.ts";
import { startCollector } from "./helpers.ts";

// Produced by the Collector's own pprofile JSON marshaler (v0.166.0), the encoder the
// `otlphttp` exporter in otelcol-ebpf-profiler uses with `encoding: json`: one profile
// with three samples over two stacks, one linked to a trace, native and Rust frames.
const fixture = (): any => JSON.parse(require("node:fs").readFileSync(`${import.meta.dir}/fixtures/otlp-profiles.json`, "utf8"));
const now = new Date("2026-12-02T12:00:00Z");

describe("OTLP profiles adapter", () => {
  test("merges samples per stack and names frames leaf first", () => {
    const parsed = parseOtlpProfiles(fixture(), now);
    if (!parsed.ok) throw new Error(parsed.error);
    const rows = [...parsed.rows].sort((a, b) => b.value - a.value);
    expect(rows).toHaveLength(3);
    // stack 1 + trace link: 3 timestamps. stack 2: 1. stack 1 without link: 1.
    expect(rows[0]).toMatchObject({
      service: "hunt-demo-api",
      trace_id: "0af7651916cd43dd8448eb211c80319c",
      sample_type: "cpu",
      unit: "count",
      period: 50_000_000,
      value: 3,
    });
    expect(rows[0]!.frames).toEqual(["api+0x41a2f0", "handle_request", "main"]);
    expect(rows[0]!.time.toISOString()).toBe(new Date(1_790_000_000_000).toISOString());
    expect(rows[0]!.profile_id).toBe("0102030405060708090a0b0c0d0e0f10");
    const byFrames = Object.fromEntries(rows.map((r) => [r.frames.join(">"), r]));
    expect(byFrames["handle_request>main"]!.trace_id).toBeNull();
    expect(byFrames["handle_request>main"]!.value).toBe(1);
    expect(rows.filter((r) => r.trace_id === null)).toHaveLength(2);
  });

  test("falls back through service attributes", () => {
    const p = fixture();
    const attrs = p.resourceProfiles[0].resource.attributes;
    p.resourceProfiles[0].resource.attributes = attrs.filter((a: any) => a.keyStrindex !== 19);
    const parsed = parseOtlpProfiles(p, now);
    if (!parsed.ok) throw new Error(parsed.error);
    expect(parsed.rows[0]!.service).toBe("api");
    p.resourceProfiles[0].resource.attributes.push({ key: "service.name", value: { stringValue: "web" } });
    const named = parseOtlpProfiles(p, now);
    if (!named.ok) throw new Error(named.error);
    expect(named.rows[0]!.service).toBe("web");
  });

  test("takes the Request Key from sample attributes and values over timestamps", () => {
    const p = fixture();
    const dict = p.dictionary;
    const k = dict.stringTable.push("hunt.scenario") - 1;
    dict.attributeTable.push({ keyStrindex: k, value: { stringValue: "upgrade" } });
    const sample = p.resourceProfiles[0].scopeProfiles[0].profiles[0].samples[1];
    sample.attributeIndices.push(dict.attributeTable.length - 1);
    sample.values = ["7"];
    const parsed = parseOtlpProfiles(p, now);
    if (!parsed.ok) throw new Error(parsed.error);
    const hit = parsed.rows.find((r) => r.scenario === "upgrade")!;
    expect(hit).toMatchObject({ request_key: "hunt.scenario=upgrade", value: 7, step: null });
  });

  test("rejects a body that is not OTLP profiles", () => {
    expect(parseOtlpProfiles({}, now).ok).toBe(false);
  });
});

describe("OTLP profiles over HTTP", () => {
  test("/v1development/profiles stores profile_samples; large bodies are allowed", async () => {
    await startCollector({}, async ({ url, db }) => {
      const res = await fetch(`${url}/v1development/profiles`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(fixture()),
      });
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ success: true });
      const rows = (
        await db.connection.runAndReadAll(
          "SELECT service, trace_id, sample_type, value, frames::JSON AS frames FROM profile_samples ORDER BY value DESC, frames::VARCHAR",
        )
      ).getRowObjectsJS() as any[];
      expect(rows).toHaveLength(3);
      expect(rows[0]).toMatchObject({ service: "hunt-demo-api", trace_id: "0af7651916cd43dd8448eb211c80319c", sample_type: "cpu", value: 3n });
      expect(JSON.parse(rows[0].frames)).toEqual(["api+0x41a2f0", "handle_request", "main"]);
      // a retried batch is idempotent (same profileId)
      await fetch(`${url}/v1development/profiles`, { method: "POST", body: JSON.stringify(fixture()) });
      const n = (await db.connection.runAndReadAll("SELECT count(*) AS n FROM profile_samples")).getRowObjectsJS();
      expect(Number((n[0] as { n: unknown }).n)).toBe(3);
    });
  });

  test("rejects garbage and applies the profile size limit", async () => {
    await startCollector({}, async ({ url }) => {
      const bad = await fetch(`${url}/v1development/profiles`, { method: "POST", body: "{}" });
      expect(bad.status).toBe(400);
    });
    expect(validateBodySize(1_000_000, "/v1development/profiles")).toBe("ok");
    expect(validateBodySize(1_000_000, "/v1/traces")).toBe("too_large");
  });
});
