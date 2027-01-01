import pkg from "../package.json" with { type: "json" };
import { browserSignals } from "./browser.ts";
import { cookieStore, memoryStore } from "./cookies.ts";

const ANONYMOUS_COOKIE = "sk_anonymous_id";
const USER_COOKIE = "sk_user_id";
const SESSION_COOKIE = "sk_session_started";
const YEAR = 31_536_000;
const SESSION_MAX_AGE = 1_800;
const SESSION_WINDOW = SESSION_MAX_AGE * 1_000;

export type Identity = {
  anonymousId: string;
  userId?: string;
  sessionStarted: number;
  touchSession(): void;
  identify(userId: string): void;
  setUserId(userId: string): void;
  eventContext(): Record<string, unknown>;
  metricAttributes(): Record<string, unknown>;
};

function uuid(): string {
  if (typeof crypto !== "undefined" && crypto.randomUUID) {
    return crypto.randomUUID();
  }
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (char) => {
    const random = Math.random() * 16;
    const value = char === "x" ? random : (random & 0x3) | 0x8;
    return Math.floor(value).toString(16);
  });
}

function pageContext(signals: object): Record<string, unknown> {
  if (typeof location === "undefined" || typeof document === "undefined") {
    return {};
  }
  const url = new URL(location.href);
  const campaign: Record<string, string> = {};
  for (const key of [
    "utm_source",
    "utm_medium",
    "utm_campaign",
    "utm_term",
    "utm_content",
  ]) {
    const value = url.searchParams.get(key);
    if (value) campaign[key] = value;
  }
  return {
    page: {
      path: url.pathname,
      url: url.href,
      search: url.search,
      title: document.title,
      referrer: document.referrer,
    },
    ...(Object.keys(campaign).length > 0 ? { campaign } : {}),
    userAgent: typeof navigator === "undefined" ? undefined : navigator.userAgent,
    ...(Object.keys(signals).length > 0 ? { browser: signals } : {}),
    locale: typeof navigator === "undefined" ? undefined : navigator.language,
    timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    screen:
      typeof window === "undefined"
        ? undefined
        : {
            width: window.screen.width,
            height: window.screen.height,
            density: window.devicePixelRatio,
          },
    library: { name: "@slopkit/web-analytics", version: pkg.version },
  };
}

export function createIdentity(opts: { cookies?: boolean } = {}): Identity {
  const useCookies = opts.cookies === true;
  let store = useCookies ? cookieStore : memoryStore();
  const storedAnonymousId = store.read(ANONYMOUS_COOKIE);
  const anonymousId = storedAnonymousId ?? uuid();
  const anonymousWrite = storedAnonymousId
    ? { ok: true }
    : store.write(ANONYMOUS_COOKIE, anonymousId, { maxAge: YEAR });
  const ephemeral = !useCookies || !anonymousWrite.ok;
  // The browser blocks cookies: keep the session for this page load instead.
  if (!anonymousWrite.ok) store = memoryStore();
  const signals = browserSignals();

  const now = Date.now();
  const storedSession = Number(store.read(SESSION_COOKIE));
  let sessionStarted =
    Number.isFinite(storedSession) && now - storedSession <= SESSION_WINDOW
      ? storedSession
      : now;
  store.write(SESSION_COOKIE, String(sessionStarted), { maxAge: SESSION_MAX_AGE });

  let userId = store.read(USER_COOKIE);

  const identity: Identity = {
    anonymousId,
    get userId() {
      return userId;
    },
    get sessionStarted() {
      return sessionStarted;
    },
    touchSession() {
      const now = Date.now();
      const rawStoredSession = store.read(SESSION_COOKIE);
      const storedSession = Number(rawStoredSession);
      if (
        !rawStoredSession ||
        !Number.isFinite(storedSession) ||
        now - storedSession > SESSION_WINDOW ||
        now - sessionStarted > SESSION_WINDOW
      ) {
        sessionStarted = now;
      } else {
        sessionStarted = storedSession;
      }
      store.write(SESSION_COOKIE, String(sessionStarted), { maxAge: SESSION_MAX_AGE });
    },
    identify(nextUserId: string) {
      identity.setUserId(nextUserId);
    },
    setUserId(nextUserId: string) {
      userId = nextUserId;
      store.write(USER_COOKIE, nextUserId, { maxAge: YEAR });
    },
    eventContext() {
      return {
        ...pageContext(signals),
        ...(ephemeral ? { anonymousIdScope: "page" } : {}),
        // Tells the collector to store no address, and to replace the id of
        // this page load with one that lasts for the day.
        ...(useCookies ? {} : { cookieless: true }),
      };
    },
    metricAttributes() {
      const url = typeof location === "undefined" ? undefined : new URL(location.href);
      return {
        anonymousId,
        // Without it nobody can tell the speed of one site from another's.
        host: url?.host,
        path: url?.pathname,
        ...(userId ? { userId } : {}),
        ...(ephemeral ? { anonymousIdScope: "page" } : {}),
        ...(useCookies ? {} : { cookieless: true }),
      };
    },
  };
  return identity;
}
