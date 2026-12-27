export const LOCAL_COLLECTOR = "http://127.0.0.1:7410";
export const SINGLE_ITEM_MAX_BYTES = 32_768;
export const EVENT_BATCH_MAX_BYTES = 4_194_304;
export const METRIC_BATCH_MAX_BYTES = 32_768;

export type EventCall = {
  userId?: string;
  anonymousId?: string;
  event?: string;
  properties?: Record<string, unknown>;
  traits?: Record<string, unknown>;
  context?: Record<string, unknown>;
  messageId?: string;
  timestamp?: string;
  [key: string]: unknown;
};

export type MetricOpts = {
  unit?: string;
  attributes?: Record<string, unknown>;
  time?: string;
  type?: string;
  messageId?: string;
};

export type MetricPoint = MetricOpts & {
  name: string;
  value: number;
};

/** The part of `fetch` the client calls. */
export type FetchLike = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

export type AnalyticsOptions = {
  host: string;
  writeKey?: string;
  flushIntervalMs?: number;
  fetchImpl?: FetchLike;
};
