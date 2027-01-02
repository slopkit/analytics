type MetricClient = {
  metrics: {
    record(name: string, value: number, opts?: {
      unit?: string;
      attributes?: Record<string, unknown>;
    }): void;
  };
};

export type EngagementBinding = {
  /** Records the time in view until now. */
  settle(): void;
  /** Starts the time of a new page, after recording the one before it. */
  page(): void;
  unbind(): void;
};

/**
 * Records `web.engagement.ms`, the time a page was in view.
 *
 * The caller runs `settle` when the page is hidden or left, before the queue is
 * sent for the last time, and `page` when a router shows another address.
 */
export function bindEngagement(client: MetricClient): EngagementBinding {
  if (
    typeof document === "undefined" ||
    typeof window === "undefined" ||
    typeof location === "undefined"
  ) {
    return { settle() {}, page() {}, unbind() {} };
  }
  let active = true;
  let visibleAt: number | undefined;
  let shown = { href: "", host: "", path: "" };
  const begin = () => {
    shown = { href: location.href, host: location.host, path: location.pathname };
    visibleAt = document.visibilityState === "visible" ? Date.now() : undefined;
  };
  begin();
  const settle = () => {
    try {
      if (!active || visibleAt === undefined) return;
      const { host, path } = shown;
      client.metrics.record("web.engagement.ms", Math.max(0, Date.now() - visibleAt), {
        unit: "ms",
        // A router has changed the address by the time `page` runs.
        attributes: { host, path },
      });
      visibleAt = undefined;
    } catch {
      // Instrumentation must not throw into the page.
    }
  };
  const onVisibilityChange = () => {
    if (document.visibilityState === "visible" && visibleAt === undefined) visibleAt = Date.now();
  };
  document.addEventListener("visibilitychange", onVisibilityChange);
  return {
    settle,
    page() {
      // The first page is announced too, just after it began.
      if (location.href === shown.href) return;
      settle();
      begin();
    },
    unbind() {
      active = false;
      document.removeEventListener("visibilitychange", onVisibilityChange);
    },
  };
}
