import type { BlockList } from "node:net";
import { parseIpList } from "./client_info.ts";
import { defaultSaltPath } from "./visitor_id.ts";
import {
  assertInstanceName,
  digestWriteKeys,
  invertMap,
  parseInstanceMap,
  type WriteKeyDigest,
} from "./instance.ts";

/** Per write key: 100 requests per second, burst 200. */
export const DEFAULT_RATE_LIMIT_PER_KEY = 100;
/** Per client source: 50 requests per second, burst 100. */
export const DEFAULT_RATE_LIMIT_PER_SOURCE = 50;

export const DEFAULT_HISTOGRAM_BOUNDS = [
  5, 10, 25, 50, 100, 250, 500, 1000, 2500, 5000, 10000,
];

export type CollectorConfig = {
  duckdbPath: string;
  httpHost: string;
  httpPort: number;
  defaultInstance: string;
  writeKeyDigests: WriteKeyDigest[];
  quackTokens: Map<string, string>;
  instanceByQuackToken: Map<string, string>;
  panelNotifyUrls: Map<string, string>;
  panelInternalToken: string;
  servedQuackToken: string;
  quackUri: string;
  quackProxy: boolean;
  trustProxy: boolean;
  clientIpHeader: string;
  countryHeader: string;
  /** Where the daily visitor salt is kept. Undefined: in memory only. */
  saltPath: string | undefined;
  /** Addresses whose cookieless visits are not stored. */
  ignoreIps: BlockList;
  /** Off: no relay_outbox rows are written, so nothing can be relayed later. */
  relay: boolean;
  upstreamUrl: string;
  upstreamWriteKey: string;
  optOut: boolean;
  relayIntervalMs: number;
  histogramBounds: number[];
  panelNotifyUrl: string;
  flushIntervalMs: number;
  rateLimitPerKey: number;
  rateLimitPerSource: number;
};

function parseRateLimit(
  raw: string | undefined,
  fallback: number,
  name: string,
): number {
  if (raw === undefined || raw.trim() === "") return fallback;
  const value = Number(raw);
  if (!Number.isFinite(value) || value < 0) {
    throw new Error(`${name} must be a number >= 0`);
  }
  return value;
}

export function loadConfig(
  env: Record<string, string | undefined>,
): CollectorConfig {
  const boundsRaw = env.COLLECTOR_HISTOGRAM_BOUNDS;
  const histogramBounds = boundsRaw
    ? boundsRaw.split(",").map((s) => Number(s.trim())).filter((n) => Number.isFinite(n))
    : DEFAULT_HISTOGRAM_BOUNDS;
  const opt = (env.COLLECTOR_OPT_OUT ?? "").toLowerCase();
  const proxy = (env.COLLECTOR_QUACK_PROXY ?? "").toLowerCase();
  const relayRaw = (env.COLLECTOR_RELAY ?? "").toLowerCase();
  const relay = !(relayRaw === "0" || relayRaw === "false" || relayRaw === "no");
  if (!relay && env.COLLECTOR_UPSTREAM_URL) {
    throw new Error(
      "COLLECTOR_RELAY is off but COLLECTOR_UPSTREAM_URL is set; unset one of them",
    );
  }
  const trust = (env.COLLECTOR_TRUST_PROXY ?? "").toLowerCase();

  const defaultInstance = assertInstanceName(env.COLLECTOR_INSTANCE ?? "local");
  let writeKeys = parseInstanceMap(env.COLLECTOR_WRITE_KEYS);
  if (writeKeys.size === 0 && env.COLLECTOR_WRITE_KEY) {
    writeKeys = new Map([[defaultInstance, env.COLLECTOR_WRITE_KEY]]);
  }
  const quackTokens = parseInstanceMap(env.COLLECTOR_QUACK_TOKENS);
  if (quackTokens.size === 0) {
    quackTokens.set(defaultInstance, env.COLLECTOR_QUACK_TOKEN ?? "panel-token");
  }
  const servedQuackToken = quackTokens.get(defaultInstance);
  if (!servedQuackToken) {
    throw new Error("served Quack token must be present in COLLECTOR_QUACK_TOKENS");
  }
  const panelNotifyUrls = parseInstanceMap(env.COLLECTOR_PANEL_NOTIFY_URLS);
  if (panelNotifyUrls.size === 0 && env.COLLECTOR_PANEL_NOTIFY_URL) {
    panelNotifyUrls.set(defaultInstance, env.COLLECTOR_PANEL_NOTIFY_URL);
  }

  const writeKeyDigests = digestWriteKeys(writeKeys);
  const duckdbPath = env.COLLECTOR_DUCKDB_PATH ?? "collector.duckdb";

  return {
    duckdbPath,
    httpHost: env.COLLECTOR_HTTP_HOST ?? "127.0.0.1",
    httpPort: Number(env.COLLECTOR_HTTP_PORT ?? 7410),
    defaultInstance,
    writeKeyDigests,
    quackTokens,
    instanceByQuackToken: invertMap(quackTokens),
    panelNotifyUrls,
    panelInternalToken: env.COLLECTOR_PANEL_INTERNAL_TOKEN ?? "",
    servedQuackToken,
    quackUri: env.COLLECTOR_QUACK_URI ?? "quack:localhost",
    quackProxy: proxy === "1" || proxy === "true" || proxy === "yes",
    trustProxy: trust === "1" || trust === "true" || trust === "yes",
    clientIpHeader: (env.COLLECTOR_CLIENT_IP_HEADER ?? "x-forwarded-for").trim().toLowerCase(),
    countryHeader: (env.COLLECTOR_COUNTRY_HEADER ?? "").trim().toLowerCase(),
    saltPath: env.COLLECTOR_SALT_PATH || defaultSaltPath(duckdbPath),
    ignoreIps: parseIpList(env.COLLECTOR_IGNORE_IPS, "COLLECTOR_IGNORE_IPS"),
    relay,
    upstreamUrl: env.COLLECTOR_UPSTREAM_URL ?? "",
    upstreamWriteKey: env.COLLECTOR_UPSTREAM_WRITE_KEY ?? "",
    optOut: opt === "1" || opt === "true" || opt === "yes",
    relayIntervalMs: Number(env.COLLECTOR_RELAY_INTERVAL_MS ?? 2000),
    histogramBounds:
      histogramBounds.length > 0 ? histogramBounds : DEFAULT_HISTOGRAM_BOUNDS,
    panelNotifyUrl: env.COLLECTOR_PANEL_NOTIFY_URL ?? "",
    flushIntervalMs: Number(env.COLLECTOR_FLUSH_INTERVAL_MS ?? 1000),
    rateLimitPerKey: parseRateLimit(
      env.COLLECTOR_RATE_LIMIT_PER_KEY,
      DEFAULT_RATE_LIMIT_PER_KEY,
      "COLLECTOR_RATE_LIMIT_PER_KEY",
    ),
    rateLimitPerSource: parseRateLimit(
      env.COLLECTOR_RATE_LIMIT_PER_SOURCE,
      DEFAULT_RATE_LIMIT_PER_SOURCE,
      "COLLECTOR_RATE_LIMIT_PER_SOURCE",
    ),
  };
}
