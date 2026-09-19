import { createAnalytics } from "@slopkit/analytics";
import { decorate } from "./client";
import { captureScriptOrigin, resetScriptOrigin, resolveHost } from "./host";
import { createIdentity } from "./identity";
import { bindPage, pageStartedAtMs } from "./instrument/page";

export { captureScriptOrigin, pageStartedAtMs };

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
  const identity = createIdentity();
  identity.touchSession();
  current = decorate(createAnalytics({
    host,
    writeKey: opts.writeKey,
    flushIntervalMs: opts.flushIntervalMs,
    fetchImpl: opts.fetchImpl,
  }), identity);
  const unbindPage = bindPage(current, () => {
    identity.touchSession();
  });
  const client = current;
  const innerClose = current.close;
  current.close = () => {
    if (current !== client) return;
    unbindPage();
    innerClose();
    current = undefined;
  };
  return current;
}
