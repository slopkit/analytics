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
  "first-input",
  "layout-shift",
  "paint",
  "navigation",
] as const;

export type VitalsBinding = {
  /** Records the vitals that are only known when the page is hidden. */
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

/** Faster events are left out, except the first input. */
const INP_MIN_MS = 40;
/** Layout shifts closer than this belong together, for at most `CLS_GROUP_MS`. */
const CLS_GAP_MS = 1_000;
const CLS_GROUP_MS = 5_000;

/**
 * The largest sum of layout shifts that follow each other. Shifts right after
 * an input do not count: the visitor expects those.
 */
function layoutShifts() {
  let worst = 0;
  let sum = 0;
  let first = -Infinity;
  let last = -Infinity;
  return {
    add(shift: LayoutShift) {
      if (shift.hadRecentInput) return;
      const at = shift.startTime;
      if (at - last >= CLS_GAP_MS || at - first >= CLS_GROUP_MS) {
        sum = 0;
        first = at;
      }
      last = at;
      sum += shift.value;
      worst = Math.max(worst, sum);
    },
    value: () => worst,
  };
}

/**
 * The slowest interaction, without one for every 50 on the page, so that a
 * long visit is not judged by a single hiccup.
 */
function interactions() {
  /** The longest event of each interaction: a click is several events. */
  const longest = new Map<number, number>();
  return {
    add(event: InteractionEvent) {
      // Moving the mouse is an event without an id, and no interaction.
      if (!event.interactionId && event.entryType !== "first-input") return;
      const id = event.interactionId ?? 0;
      longest.set(id, Math.max(longest.get(id) ?? 0, event.duration));
    },
    value(): number | undefined {
      // Browsers that do not count interactions report the slowest one.
      const count = (performance as { interactionCount?: number }).interactionCount ?? 0;
      const slowest = [...longest.values()].sort((a, b) => b - a);
      return slowest[Math.min(slowest.length - 1, Math.floor(count / 50))];
    },
  };
}

type LayoutShift = PerformanceEntry & { value: number; hadRecentInput: boolean };
type InteractionEvent = PerformanceEntry & { interactionId?: number };

/**
 * Records `web.vital.*`, each at most once per page load.
 *
 * FCP and TTFB are final when the browser reports them. The others can still
 * change: a larger element appears, the layout shifts again, a click is slower.
 * So they are recorded when the page is first hidden, and INP when it is first
 * hidden after an interaction. The caller runs `settle` at that moment, before
 * the queue is sent for the last time.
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
  const cls = layoutShifts();
  const inp = interactions();
  // In the background nothing is painted until the visitor opens the tab.
  let layoutDone = wasHidden();
  let inpDone = false;
  // A router may show another address by the time a vital is recorded.
  const loaded = { host: location.host, path: location.pathname };
  const handle = (entries: PerformanceEntry[]) => {
    for (const entry of entries) {
      try {
        let name: string | undefined;
        let value: number | undefined;
        if (entry.entryType === "largest-contentful-paint") {
          lcp = entry.startTime;
        } else if (entry.entryType === "event" || entry.entryType === "first-input") {
          inp.add(entry as InteractionEvent);
        } else if (entry.entryType === "layout-shift") {
          cls.add(entry as LayoutShift);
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
          client.metrics.record(name, value, { unit: "ms" });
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
      const options = { type, buffered: true, durationThreshold: INP_MIN_MS };
      observer.observe(options);
    } catch {
      // Unsupported entry types are skipped.
    }
  }
  return {
    settle() {
      if (!active) return;
      try {
        // Taken entries are not delivered again, and may be of any type.
        handle(observer.takeRecords());
        if (!layoutDone) {
          layoutDone = true;
          if (lcp !== undefined) {
            client.metrics.record("web.vital.lcp", lcp, { unit: "ms", attributes: loaded });
          }
          // No shift is a good result, unless the browser cannot tell.
          if (PerformanceObserver.supportedEntryTypes?.includes("layout-shift")) {
            client.metrics.record("web.vital.cls", cls.value(), { unit: "1", attributes: loaded });
          }
        }
        const slowest = inpDone ? undefined : inp.value();
        if (slowest !== undefined) {
          inpDone = true;
          client.metrics.record("web.vital.inp", slowest, { unit: "ms", attributes: loaded });
        }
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
