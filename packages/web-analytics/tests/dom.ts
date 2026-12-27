export type CookieJar = { raw: string; writable: boolean; writes: string[]; reads: number };
type Listener = EventListenerOrEventListenerObject;

export function installDom(opts?: {
  href?: string;
  cookieWritable?: boolean;
  cookieThrows?: boolean;
  https?: boolean;
}): {
  cookies: CookieJar;
  dispatchDocument(type: string, event: Event): void;
  dispatchWindow(type: string, event: Event): void;
  hide(type: "visibilitychange" | "pagehide"): Promise<void>;
  uninstall(): void;
} {
  const cookies: CookieJar = {
    raw: "",
    writable: opts?.cookieWritable !== false,
    writes: [],
    reads: 0,
  };
  const documentListeners = new Map<string, Set<Listener>>();
  const windowListeners = new Map<string, Set<Listener>>();
  const url = new URL(opts?.href ?? "https://app.example/pricing?utm_source=news");
  const prev = {
    document: globalThis.document,
    window: globalThis.window,
    location: globalThis.location,
    navigator: globalThis.navigator,
    history: globalThis.history,
  };
  const doc = {
    cookie: "",
    title: "Pricing",
    referrer: "https://google.com/",
    visibilityState: "visible",
    addEventListener(type: string, listener: Listener) {
      let listeners = documentListeners.get(type);
      if (!listeners) {
        listeners = new Set();
        documentListeners.set(type, listeners);
      }
      listeners.add(listener);
    },
    removeEventListener(type: string, listener: Listener) {
      documentListeners.get(type)?.delete(listener);
    },
  };
  Object.defineProperty(doc, "cookie", {
    get() {
      cookies.reads += 1;
      return cookies.raw;
    },
    set(v: string) {
      cookies.writes.push(v);
      if (opts?.cookieThrows) throw new Error("cookie blocked");
      if (!cookies.writable) return;
      const [pair] = v.split(";");
      const [name, value] = pair.split("=");
      const parts = cookies.raw ? cookies.raw.split("; ") : [];
      const next = parts.filter((p) => !p.startsWith(`${name}=`));
      next.push(`${name}=${value}`);
      cookies.raw = next.join("; ");
    },
    configurable: true,
  });
  globalThis.document = doc as unknown as Document;
  globalThis.location = url as unknown as Location;
  globalThis.navigator = {
    userAgent: "TestUA",
    language: "en-US",
  } as Navigator;
  globalThis.window = {
    screen: { width: 1440, height: 900, devicePixelRatio: 2 },
    addEventListener(type: string, listener: Listener) {
      let listeners = windowListeners.get(type);
      if (!listeners) windowListeners.set(type, (listeners = new Set()));
      listeners.add(listener);
    },
    removeEventListener(type: string, listener: Listener) {
      windowListeners.get(type)?.delete(listener);
    },
    devicePixelRatio: 2,
  } as unknown as Window & typeof globalThis;
  if (!globalThis.history) {
    globalThis.history = {
      pushState() {},
      replaceState() {},
    } as unknown as History;
  }
  return {
    cookies,
    dispatchDocument(type: string, event: Event) {
      for (const listener of documentListeners.get(type) ?? []) {
        if (typeof listener === "function") listener.call(doc, event);
        else listener.handleEvent(event);
      }
    },
    dispatchWindow(type: string, event: Event) {
      for (const listener of windowListeners.get(type) ?? []) {
        if (typeof listener === "function") listener.call(globalThis.window, event);
        else listener.handleEvent(event);
      }
    },
    /** Hides the tab. As in a browser, microtasks run after each listener. */
    async hide(type) {
      const pagehide = type === "pagehide";
      if (!pagehide) doc.visibilityState = "hidden";
      const listeners = (pagehide ? windowListeners : documentListeners).get(type) ?? [];
      for (const listener of Array.from(listeners)) {
        (listener as (event: Event) => void)(new Event(type));
        for (let i = 0; i < 10; i++) await Promise.resolve();
      }
      doc.visibilityState = "visible";
    },
    uninstall() {
      globalThis.document = prev.document;
      globalThis.window = prev.window;
      globalThis.location = prev.location;
      globalThis.navigator = prev.navigator;
      globalThis.history = prev.history;
    },
  };
}

/** A `history` whose calls move `location`, as a browser's do. */
export function installHistory(onUrl: (url: string) => void = () => {}): void {
  const move = (_state: unknown, _title: string, url?: string | URL | null) => {
    if (url == null) return;
    onUrl(String(url));
    const at = globalThis.location as unknown as URL;
    at.href = new URL(String(url), at.href).href;
  };
  globalThis.history = { pushState: move, replaceState: move } as unknown as History;
}
