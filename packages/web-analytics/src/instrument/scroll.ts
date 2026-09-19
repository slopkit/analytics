type MetricClient = {
  metrics: {
    record(name: string, value: number, opts?: {
      unit?: string;
      attributes?: Record<string, unknown>;
    }): void;
  };
};

export function bindScroll(
  client: MetricClient,
  onReset?: (reset: () => void) => void,
): () => void {
  if (typeof window === "undefined" || typeof document === "undefined") {
    return () => {};
  }
  let active = true;
  let steps = new Set<number>();
  const reset = () => {
    steps = new Set();
  };
  onReset?.(reset);
  const onScroll = () => {
    try {
      if (!active) return;
      const height = document.documentElement.scrollHeight;
      if (height <= 0) return;
      const percent = Math.max(
        0,
        Math.min(100, Math.round(((window.scrollY + window.innerHeight) / height) * 100)),
      );
      const step = Math.floor(percent / 5) * 5;
      if (step <= 0 || steps.has(step)) return;
      steps.add(step);
      client.metrics.record("web.scroll.depth", performance.now(), {
        unit: "ms",
        attributes: { percent: step },
      });
    } catch {
      // Instrumentation must not throw into the page.
    }
  };
  window.addEventListener("scroll", onScroll);
  return () => {
    active = false;
    window.removeEventListener("scroll", onScroll);
  };
}
