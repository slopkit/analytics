import type { EventCall } from "@slopkit/analytics";

type PageClient = {
  events: {
    page(body: EventCall): void;
  };
};

let pageStartedAt = 0;

export function pageStartedAtMs(): number {
  return pageStartedAt;
}

export function bindPage(
  client: PageClient,
  onPage: () => void,
): () => void {
  if (
    typeof document === "undefined" ||
    typeof window === "undefined" ||
    typeof location === "undefined" ||
    typeof history === "undefined"
  ) {
    return () => {};
  }

  let active = true;
  let lastHref: string | undefined;
  const firePage = () => {
    if (!active) return;
    // Routers call replaceState to save the scroll position, and a fragment
    // link fires popstate and hashchange: only a new address is a new page.
    if (location.href === lastHref) return;
    lastHref = location.href;
    const url = new URL(location.href);
    client.events.page({
      properties: {
        path: url.pathname,
        title: document.title,
        url: url.href,
        referrer: document.referrer,
        search: url.search,
      },
    });
    pageStartedAt = Date.now();
    onPage();
  };

  const originalPushState = history.pushState;
  const originalReplaceState = history.replaceState;
  const onPopState = () => firePage();
  const onHashChange = () => firePage();

  history.pushState = function (...args) {
    const result = Reflect.apply(originalPushState, history, args);
    firePage();
    return result;
  };
  history.replaceState = function (...args) {
    const result = Reflect.apply(originalReplaceState, history, args);
    firePage();
    return result;
  };
  window.addEventListener("popstate", onPopState);
  window.addEventListener("hashchange", onHashChange);
  queueMicrotask(firePage);

  return () => {
    active = false;
    history.pushState = originalPushState;
    history.replaceState = originalReplaceState;
    window.removeEventListener("popstate", onPopState);
    window.removeEventListener("hashchange", onHashChange);
  };
}
