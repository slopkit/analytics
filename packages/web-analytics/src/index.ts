import { createAnalytics } from "@slopkit/analytics";
import { decorate } from "./client";
import { captureScriptOrigin, resetScriptOrigin, resolveHost } from "./host";
import { createIdentity } from "./identity";
import { bindPage, pageStartedAtMs } from "./instrument/page";
import { bindVitals } from "./instrument/vitals";
import { bindNavigation } from "./instrument/navigation";
import { bindScroll } from "./instrument/scroll";
import { bindEngagement } from "./instrument/engagement";
import { bindForms } from "./instrument/forms";
import { bindErrors } from "./instrument/errors";
import { bindClicks } from "./instrument/clicks";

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
  let resetScroll = () => {};
  let resetEngagement = () => {};
  const unbindPage = bindPage(current, () => {
    identity.touchSession();
    resetScroll();
    resetEngagement();
  });
  const unbindVitals = bindVitals(current);
  const unbindNavigation = bindNavigation(current);
  const unbindScroll = bindScroll(current, (reset) => {
    resetScroll = reset;
  });
  const unbindEngagement = bindEngagement(current, (reset) => {
    resetEngagement = reset;
  });
  const unbindForms = bindForms(current);
  const unbindErrors = bindErrors(current);
  const unbindClicks = bindClicks(current, identity);
  const client = current;
  const innerClose = current.close;
  current.close = () => {
    if (current !== client) return;
    unbindPage();
    unbindVitals();
    unbindNavigation();
    unbindScroll();
    unbindEngagement();
    unbindForms();
    unbindErrors();
    unbindClicks();
    innerClose();
    current = undefined;
  };
  return current;
}
