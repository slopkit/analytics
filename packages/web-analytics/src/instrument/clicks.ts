import type { Identity } from "../identity";
import { buildDomPath, fitClickEvent } from "./dom-path";
import { pageStartedAtMs } from "./page";

type ClickClient = {
  events: {
    track(body: { event: string; properties: Record<string, unknown> }): void;
  };
};

export type ClickMeta = {
  pageStartedAt: number;
  sessionStarted: number;
  now?: number;
};

function isElement(target: EventTarget | null): target is Element {
  return Boolean(target && typeof (target as Element).tagName === "string");
}

function textFor(element: Element): string {
  const tag = element.tagName.toLowerCase();
  if (tag === "input" || tag === "textarea" || tag === "select") return "";
  return Array.from(element.textContent ?? "").slice(0, 256).join("");
}

export function buildClickProperties(
  target: Element,
  meta: ClickMeta,
) {
  const anchor = target.closest?.("a[href]");
  const href = anchor?.getAttribute("href") ?? "";
  let outbound = false;
  if (href && typeof location !== "undefined") {
    outbound = new URL(href, location.href).host !== location.host;
  }
  const now = meta.now ?? Date.now();
  return {
    tag: target.tagName.toLowerCase(),
    id: target.id || null,
    name: target.getAttribute("name"),
    class: Array.from(target.classList),
    text: textFor(target),
    href,
    path: typeof location === "undefined" ? "" : location.pathname,
    outbound,
    pageMs: now - meta.pageStartedAt,
    sessionMs: now - meta.sessionStarted,
    domPath: buildDomPath(target),
  };
}

export function bindClicks(client: ClickClient, identity: Identity): () => void {
  if (typeof document === "undefined") return () => {};

  let active = true;
  const onClick = (event: Event) => {
    try {
      if (!active || !isElement(event.target)) return;
      if (event.target.closest?.("input[type=password]")) return;
      const body = fitClickEvent({
        event: "Click",
        properties: buildClickProperties(event.target, {
          pageStartedAt: pageStartedAtMs(),
          sessionStarted: identity.sessionStarted,
        }),
        anonymousId: identity.anonymousId,
        ...(identity.userId ? { userId: identity.userId } : {}),
        context: identity.eventContext(),
        messageId: crypto.randomUUID(),
        timestamp: new Date().toISOString(),
        type: "track",
      });
      if (!body) return;
      client.events.track(body);
    } catch {
      // Instrumentation must not throw into the page.
    }
  };

  document.addEventListener("click", onClick, true);
  return () => {
    active = false;
    document.removeEventListener("click", onClick, true);
  };
}
