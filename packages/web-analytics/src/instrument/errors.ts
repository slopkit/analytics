type ErrorClient = {
  events: {
    track(body: { event: string; properties: Record<string, unknown> }): void;
  };
};

function truncateStack(stack: unknown): string | undefined {
  return typeof stack === "string" ? stack.slice(0, 1024) : undefined;
}

export function bindErrors(client: ErrorClient): () => void {
  if (typeof window === "undefined") return () => {};

  let active = true;
  const onError = (event: ErrorEvent) => {
    try {
      if (!active) return;
      client.events.track({
        event: "JS Error",
        properties: {
          message: event.message,
          filename: event.filename,
          lineno: event.lineno,
          colno: event.colno,
          stack: truncateStack(event.error?.stack),
          kind: "error",
        },
      });
    } catch {
      // Instrumentation must not throw into the page.
    }
  };
  const onUnhandledRejection = (event: PromiseRejectionEvent) => {
    try {
      if (!active) return;
      const reason = event.reason;
      client.events.track({
        event: "JS Error",
        properties: {
          message: String(reason),
          stack: truncateStack(reason && typeof reason === "object" ? reason.stack : undefined),
          kind: "unhandledrejection",
        },
      });
    } catch {
      // Instrumentation must not throw into the page.
    }
  };

  window.addEventListener("error", onError);
  window.addEventListener("unhandledrejection", onUnhandledRejection);
  return () => {
    active = false;
    window.removeEventListener("error", onError);
    window.removeEventListener("unhandledrejection", onUnhandledRejection);
  };
}
