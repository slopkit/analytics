type MetricClient = {
  metrics: {
    record(name: string, value: number, opts?: {
      unit?: string;
      attributes?: Record<string, unknown>;
    }): void;
  };
};

const vitalTypes = [
  "largest-contentful-paint",
  "event",
  "layout-shift",
  "paint",
  "navigation",
] as const;

export type VitalsBinding = {
  /** Records the largest contentful paint, the first time it is called. */
  settle(): void;
  unbind(): void;
};

/** Whether the page was in the background at any time until now. */
function wasHidden(): boolean {
  if (document.visibilityState === "hidden") return true;
  try {
    // Chromium only. Elsewhere a tab shown before the SDK starts is missed.
    return performance
      .getEntriesByType("visibility-state")
      .some((entry) => entry.name === "hidden");
  } catch {
    return false;
  }
}

/**
 * Records `web.vital.*`, each once per page load.
 *
 * The browser reports a largest contentful paint whenever a larger element
 * appears, until the first input, so only the last one before the page is
 * hidden is the value. The caller runs `settle` at that moment, before the
 * queue is sent for the last time.
 */
export function bindVitals(client: MetricClient): VitalsBinding {
  if (
    typeof PerformanceObserver === "undefined" ||
    typeof document === "undefined" ||
    typeof location === "undefined"
  ) {
    return { settle() {}, unbind() {} };
  }

  const seen = new Set<string>();
  let active = true;
  let lcp: number | undefined;
  // In the background nothing is painted until the visitor opens the tab.
  let lcpDone = wasHidden();
  // A router may show another address by the time the LCP is recorded.
  const loaded = { host: location.host, path: location.pathname };
  const handle = (entries: PerformanceEntry[]) => {
    for (const entry of entries) {
      try {
        let name: string | undefined;
        let value: number | undefined;
        let unit = "ms";
        if (entry.entryType === "largest-contentful-paint") {
          lcp = entry.startTime;
        } else if (entry.entryType === "event") {
          name = "web.vital.inp";
          value = entry.duration;
        } else if (entry.entryType === "layout-shift") {
          name = "web.vital.cls";
          value = (entry as PerformanceEntry & { value: number }).value;
          unit = "1";
        } else if (
          entry.entryType === "paint" &&
          entry.name === "first-contentful-paint"
        ) {
          name = "web.vital.fcp";
          value = entry.startTime;
        } else if (entry.entryType === "navigation") {
          name = "web.vital.ttfb";
          value = (entry as PerformanceNavigationTiming).responseStart;
        }
        if (name && value !== undefined && !seen.has(name)) {
          seen.add(name);
          client.metrics.record(name, value, { unit });
        }
      } catch {
        // Instrumentation must not throw into the page.
      }
    }
  };
  const observer = new PerformanceObserver((list) => {
    if (active) handle(list.getEntries());
  });

  for (const type of vitalTypes) {
    try {
      observer.observe({ type, buffered: true });
    } catch {
      // Unsupported entry types are skipped.
    }
  }
  return {
    settle() {
      if (!active || lcpDone) return;
      lcpDone = true;
      try {
        // Taken entries are not delivered again, and may be of any type.
        handle(observer.takeRecords());
        if (lcp === undefined) return;
        client.metrics.record("web.vital.lcp", lcp, { unit: "ms", attributes: loaded });
      } catch {
        // Instrumentation must not throw into the page.
      }
    },
    unbind() {
      active = false;
      try {
        observer.disconnect();
      } catch {
        // Instrumentation must not throw into the page.
      }
    },
  };
}
