type MetricClient = {
  metrics: {
    record(name: string, value: number, opts?: {
      unit?: string;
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

export function bindVitals(client: MetricClient): () => void {
  if (typeof PerformanceObserver === "undefined") return () => {};

  const seen = new Set<string>();
  let active = true;
  const observer = new PerformanceObserver((list) => {
    if (!active) return;
    for (const entry of list.getEntries()) {
      try {
        let name: string | undefined;
        let value: number | undefined;
        let unit = "ms";
        if (entry.entryType === "largest-contentful-paint") {
          name = "web.vital.lcp";
          value = entry.startTime;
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
  });

  for (const type of vitalTypes) {
    try {
      observer.observe({ type, buffered: true });
    } catch {
      // Unsupported entry types are skipped.
    }
  }
  return () => {
    active = false;
    try {
      observer.disconnect();
    } catch {
      // Instrumentation must not throw into the page.
    }
  };
}
