import type { EventCall } from "@slopkit/analytics";

type PageClient = {
  events: {
    page(body: EventCall): void;
  };
};

/** How long a page waits for its title before it is sent with the one shown. */
const TITLE_WAIT_MS = 5_000;
/** The same, when the title shown is not the last page's and so may be right. */
const TITLE_FIRST_WAIT_MS = 1_000;
const TITLE_POLL_MS = 50;

let pageStartedAt = 0;

export function pageStartedAtMs(): number {
  return pageStartedAt;
}

export type PageBinding = {
  /** Sends the page that still waits for its title, if there is one. */
  settle(): void;
  unbind(): void;
};

/**
 * Sends a `page` on load and whenever the address changes.
 *
 * A router changes the address before it sets the title: Astro shows the old
 * title during `pushState`, and on back and forward the new page is not even
 * fetched yet. So a page after the first waits until the title changes. It
 * keeps the time, address and context of the navigation.
 *
 * The caller runs `settle` when the page is hidden, before the queue is sent
 * for the last time.
 */
export function bindPage(
  client: PageClient,
  eventContext: () => Record<string, unknown>,
  onPage: () => void,
): PageBinding {
  if (
    typeof document === "undefined" ||
    typeof window === "undefined" ||
    typeof location === "undefined" ||
    typeof history === "undefined"
  ) {
    return { settle() {}, unbind() {} };
  }

  let active = true;
  let lastHref: string | undefined;
  /** The last page sent with a title. */
  let titled: { path: string; title: string } | undefined;
  let settle = (_navigated = false) => {};
  const firePage = () => {
    if (!active) return;
    // Routers call replaceState to save the scroll position, and a fragment
    // link fires popstate and hashchange: only a new address is a new page.
    if (location.href === lastHref) return;
    settle(true);
    lastHref = location.href;
    const url = new URL(location.href);
    const startedAt = Date.now();
    const context = eventContext();
    const referrer = document.referrer;
    const send = (title: string | undefined) => {
      if (title !== undefined) titled = { path: url.pathname, title };
      const page = {
        path: url.pathname,
        title,
        url: url.href,
        referrer,
        search: url.search,
      };
      client.events.page({
        timestamp: new Date(startedAt).toISOString(),
        properties: page,
        // An absent campaign must hide the one of the address shown by now.
        context: { campaign: undefined, ...context, page },
      });
    };
    pageStartedAt = startedAt;
    onPage();
    if (!titled) {
      send(document.title);
      return;
    }

    const oldTitle = document.title;
    // Some routers set the title first. Waiting long would then pick up the
    // title of the page after this one.
    const titleFirst = oldTitle !== titled.title;
    const samePath = url.pathname === titled.path;
    const wait = titleFirst ? TITLE_FIRST_WAIT_MS : TITLE_WAIT_MS;
    // A lazy route can leave the document without a title until it has loaded.
    const isNew = (title: string) => title !== "" && title !== oldTitle;
    const finish = (title: string | undefined) => {
      clearInterval(timer);
      settle = () => {};
      send(title);
    };
    const timer = setInterval(() => {
      if (isNew(document.title) || Date.now() - startedAt >= wait) finish(document.title);
    }, TITLE_POLL_MS);
    settle = (navigated = false) => {
      // After a navigation the title shown may already be the next page's.
      const title = navigated ? oldTitle : document.title;
      // Send no title rather than the previous page's.
      const own = isNew(title) || titleFirst || samePath;
      finish(own && title !== "" ? title : undefined);
    };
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

  return {
    settle: () => settle(),
    unbind() {
      settle();
      active = false;
      history.pushState = originalPushState;
      history.replaceState = originalReplaceState;
      window.removeEventListener("popstate", onPopState);
      window.removeEventListener("hashchange", onHashChange);
    },
  };
}
