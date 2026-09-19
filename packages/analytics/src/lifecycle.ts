export function bindPageLifecycle(flushQuiet: () => void): () => void {
  if (typeof document === "undefined" || typeof window === "undefined") {
    return () => {};
  }
  const onHide = () => {
    if (document.visibilityState === "hidden") flushQuiet();
  };
  document.addEventListener("visibilitychange", onHide);
  window.addEventListener("pagehide", flushQuiet);
  return () => {
    document.removeEventListener("visibilitychange", onHide);
    window.removeEventListener("pagehide", flushQuiet);
  };
}
