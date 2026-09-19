type FormClient = {
  events: {
    track(body: { event: string; properties: Record<string, unknown> }): void;
  };
};

export function bindForms(client: FormClient): () => void {
  if (typeof document === "undefined") return () => {};

  let active = true;
  const onSubmit = (event: Event) => {
    try {
      if (!active) return;
      const target = event.target;
      if (
        typeof HTMLFormElement === "undefined" ||
        !(target instanceof HTMLFormElement)
      ) {
        return;
      }
      client.events.track({
        event: "Form Submitted",
        properties: {
          id: target.id,
          name: target.name,
          action: target.action,
          method: target.method,
        },
      });
    } catch {
      // Instrumentation must not throw into the page.
    }
  };

  document.addEventListener("submit", onSubmit, true);
  return () => {
    active = false;
    document.removeEventListener("submit", onSubmit, true);
  };
}
