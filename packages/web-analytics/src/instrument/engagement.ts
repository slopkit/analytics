type MetricClient = {
  metrics: {
    record(name: string, value: number, opts?: { unit?: string }): void;
  };
};

export function bindEngagement(
  client: MetricClient,
  onReset?: (reset: () => void) => void,
): () => void {
  if (typeof document === "undefined" || typeof window === "undefined") {
    return () => {};
  }
  let active = true;
  let visibleAt: number | undefined = Date.now();
  const reset = () => {
    visibleAt = document.visibilityState === "visible" ? Date.now() : undefined;
  };
  onReset?.(reset);
  const record = () => {
    try {
      if (!active || visibleAt === undefined) return;
      client.metrics.record("web.engagement.ms", Math.max(0, Date.now() - visibleAt), {
        unit: "ms",
      });
      visibleAt = undefined;
    } catch {
      // Instrumentation must not throw into the page.
    }
  };
  const onVisibilityChange = () => {
    try {
      if (document.visibilityState === "hidden") record();
      else if (visibleAt === undefined) visibleAt = Date.now();
    } catch {
      // Instrumentation must not throw into the page.
    }
  };
  const onPageHide = () => record();
  document.addEventListener("visibilitychange", onVisibilityChange);
  window.addEventListener("pagehide", onPageHide);
  return () => {
    active = false;
    document.removeEventListener("visibilitychange", onVisibilityChange);
    window.removeEventListener("pagehide", onPageHide);
  };
}
