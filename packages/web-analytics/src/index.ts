import { createAnalytics } from "@slopkit/analytics";
import { captureScriptOrigin, resetScriptOrigin, resolveHost } from "./host";

export { captureScriptOrigin };

export type WebInitOptions = {
  writeKey?: string;
  host?: string;
  flushIntervalMs?: number;
  fetchImpl?: typeof fetch;
};

let current: ReturnType<typeof createAnalytics> | undefined;

export function resetWebAnalyticsForTests(): void {
  current?.close();
  current = undefined;
  resetScriptOrigin();
}

export function init(writeKeyOrOpts: string | WebInitOptions) {
  if (current) return current;
  const opts =
    typeof writeKeyOrOpts === "string"
      ? { writeKey: writeKeyOrOpts }
      : writeKeyOrOpts;
  const host = resolveHost(opts.host);
  current = createAnalytics({
    host,
    writeKey: opts.writeKey,
    flushIntervalMs: opts.flushIntervalMs,
    fetchImpl: opts.fetchImpl,
  });
  const innerClose = current.close;
  current.close = () => {
    innerClose();
    current = undefined;
  };
  return current;
}
