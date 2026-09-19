type MetricClient = {
  metrics: {
    record(name: string, value: number, opts?: { unit?: string }): void;
  };
};

export function bindNavigation(client: MetricClient): () => void {
  if (typeof window === "undefined") return () => {};
  let active = true;
  const onLoad = () => {
    try {
      if (!active) return;
      const entry = performance.getEntriesByType("navigation")[0] as
        | PerformanceNavigationTiming
        | undefined;
      const value = entry?.duration ?? entry?.loadEventEnd;
      if (value !== undefined) {
        client.metrics.record("web.navigation.duration", value, { unit: "ms" });
      }
    } catch {
      // Instrumentation must not throw into the page.
    }
  };
  window.addEventListener("load", onLoad);
  return () => {
    active = false;
    window.removeEventListener("load", onLoad);
  };
}
