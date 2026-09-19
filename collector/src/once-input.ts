export type OnceEvent = {
  eventId: string;
  anonymousId: string;
  name: string;
  catalogVersion: string;
  timestamp: string;
  properties: unknown;
};

export type OnceMetric = {
  name: string;
  value: number;
  unit?: string;
  attributes?: unknown;
  time?: string;
  messageId?: string;
};

export function parseOnceInput(stdin: string): {
  event: OnceEvent;
  metrics: OnceMetric[];
} {
  const parsed = JSON.parse(stdin.trim()) as unknown;
  if (parsed && typeof parsed === "object" && "event" in parsed) {
    const envelope = parsed as { event: OnceEvent; metrics?: OnceMetric[] };
    return {
      event: envelope.event,
      metrics: Array.isArray(envelope.metrics) ? envelope.metrics : [],
    };
  }
  return { event: parsed as OnceEvent, metrics: [] };
}

export function metricsIngestUrl(ingestUrl: string): string {
  if (ingestUrl.endsWith("/v1/batch")) {
    return `${ingestUrl.slice(0, -"/v1/batch".length)}/v1/metrics`;
  }
  return `${ingestUrl.replace(/\/+$/, "")}/v1/metrics`;
}
