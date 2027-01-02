import { createAnalytics, type FetchLike } from "@slopkit/analytics";
import { decorate } from "./client.ts";
import { captureScriptOrigin, resetScriptOrigin, resolveHost } from "./host.ts";
import { createIdentity } from "./identity.ts";
import { bindPage, pageStartedAtMs, type PageBinding } from "./instrument/page.ts";
import { bindVitals, type VitalsBinding } from "./instrument/vitals.ts";
import { bindNavigation } from "./instrument/navigation.ts";
import { bindScroll } from "./instrument/scroll.ts";
import { bindEngagement, type EngagementBinding } from "./instrument/engagement.ts";
import { bindForms } from "./instrument/forms.ts";
import { bindErrors } from "./instrument/errors.ts";
import { bindClicks } from "./instrument/clicks.ts";

export { captureScriptOrigin, pageStartedAtMs };

/** What `init` binds. Each is on unless set to `false`. */
export type WebInstruments = {
  /** `page()` on load and on history changes. */
  page?: boolean;
  /** `web.vital.*` metrics. */
  vitals?: boolean;
  /** `web.navigation.duration`. */
  navigation?: boolean;
  /** `web.scroll.depth`. */
  scroll?: boolean;
  /** `web.engagement.ms`. */
  engagement?: boolean;
  /** `Form Submitted` (id, name, action, method; never field values). */
  forms?: boolean;
  /** `JS Error`. */
  errors?: boolean;
  /** `Click`, which carries up to 256 characters of the clicked element's text. */
  clicks?: boolean;
};

export type WebInitOptions = {
  writeKey?: string;
  host?: string;
  /**
   * How often the queue is sent. By default after 1 second and then every 5
   * seconds. `0` sends it only on `flush` and when the page is hidden or left.
   */
  flushIntervalMs?: number;
  fetchImpl?: FetchLike;
  /**
   * By default nothing is kept in the visitor's browser: the anonymous id,
   * session and identified user live in memory until the next full page load.
   * The collector replaces that id with one that is the same for the visitor
   * until midnight UTC, and does not store their IP address. Set to `true` to
   * keep the ids in first-party cookies for up to a year, which also counts
   * returning visitors and stores the address.
   */
  cookies?: boolean;
  /**
   * Turn instruments off, for example `{ clicks: false }` on a site whose
   * links and buttons show people's names or posts.
   */
  instruments?: WebInstruments;
};

/** Early, so a short visit does not depend on the request sent while leaving. */
const FIRST_FLUSH_MS = 1_000;
const FLUSH_INTERVAL_MS = 5_000;
/** Browsers refuse `keepalive` requests over 64 KiB, headers included in some. */
const KEEPALIVE_MAX_BYTES = 60_000;

const off = () => {};

/** Runs `onHide` when the tab is hidden or left. */
function bindHide(onHide: () => void): () => void {
  if (typeof document === "undefined" || typeof window === "undefined") return off;
  const onVisibilityChange = () => {
    if (document.visibilityState === "hidden") onHide();
  };
  document.addEventListener("visibilitychange", onVisibilityChange);
  window.addEventListener("pagehide", onHide);
  return () => {
    document.removeEventListener("visibilitychange", onVisibilityChange);
    window.removeEventListener("pagehide", onHide);
  };
}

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
  const identity = createIdentity({ cookies: opts.cookies });
  identity.touchSession();
  const fetchImpl = opts.fetchImpl ?? fetch;
  let page: PageBinding = { settle: off, unbind: off };
  let vitals: VitalsBinding = { settle: off, unbind: off };
  let engagement: EngagementBinding = { settle: off, page: off, unbind: off };
  // Bound before createAnalytics binds the same events to send the queue:
  // listeners run in that order, so what waits for this is still in time.
  const unbindHide = bindHide(() => {
    page.settle();
    vitals.settle();
    engagement.settle();
  });
  current = decorate(createAnalytics({
    host,
    writeKey: opts.writeKey,
    flushIntervalMs: opts.flushIntervalMs ?? 0,
    // A refused batch stays in the queue and only grows, so send it without.
    fetchImpl: (input, request) => fetchImpl(input, {
      ...request,
      keepalive: request?.keepalive &&
        new TextEncoder().encode(String(request.body)).length <= KEEPALIVE_MAX_BYTES,
    }),
  }), identity);
  const on = (name: keyof WebInstruments) => opts.instruments?.[name] !== false;
  const client = current;
  let resetScroll = () => {};
  if (on("page")) {
    page = bindPage(client, identity.eventContext, () => {
      identity.touchSession();
      resetScroll();
      engagement.page();
    });
  }
  if (on("vitals")) vitals = bindVitals(client);
  const unbindNavigation = on("navigation") ? bindNavigation(client) : off;
  const unbindScroll = on("scroll")
    ? bindScroll(client, (reset) => {
        resetScroll = reset;
      })
    : off;
  if (on("engagement")) engagement = bindEngagement(client);
  const unbindForms = on("forms") ? bindForms(client) : off;
  const unbindErrors = on("errors") ? bindErrors(client) : off;
  const unbindClicks = on("clicks") ? bindClicks(client, identity) : off;
  const innerFlush = current.flush;
  let flushTimer: ReturnType<typeof setTimeout> | undefined;
  const flushAfter = (ms: number) => {
    flushTimer = setTimeout(() => {
      void innerFlush().catch(off);
      flushAfter(FLUSH_INTERVAL_MS);
    }, ms);
    (flushTimer as { unref?: () => void }).unref?.();
  };
  if (opts.flushIntervalMs === undefined) flushAfter(FIRST_FLUSH_MS);
  current.flush = () => {
    page.settle();
    return innerFlush();
  };
  const innerClose = current.close;
  current.close = () => {
    if (current !== client) return;
    page.unbind();
    unbindHide();
    vitals.unbind();
    unbindNavigation();
    unbindScroll();
    engagement.unbind();
    unbindForms();
    unbindErrors();
    unbindClicks();
    clearTimeout(flushTimer);
    // Closing stops the timer that would send the page just settled.
    void innerFlush().catch(off);
    innerClose();
    current = undefined;
  };
  return current;
}
