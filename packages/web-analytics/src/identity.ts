import pkg from "../package.json" with { type: "json" };
import { readCookie, writeCookie } from "./cookies";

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
  ephemeral: boolean;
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

function pageContext(): Record<string, unknown> {
  if (typeof location === "undefined" || typeof document === "undefined") {
    return {};
  }
  const url = new URL(location.href);
  const campaign: Record<string, string> = {};
  for (const key of ["source", "medium", "campaign", "term", "content"]) {
    const value = url.searchParams.get(`utm_${key}`);
    if (value) campaign[key] = value;
  }
  return {
    page: {
      path: url.pathname,
      search: url.search,
      title: document.title,
      referrer: document.referrer,
    },
    ...(Object.keys(campaign).length > 0 ? { campaign } : {}),
    userAgent: typeof navigator === "undefined" ? undefined : navigator.userAgent,
    locale: typeof navigator === "undefined" ? undefined : navigator.language,
    library: { name: "@slopkit/web-analytics", version: pkg.version },
  };
}

export function createIdentity(): Identity {
  const storedAnonymousId = readCookie(ANONYMOUS_COOKIE);
  const anonymousId = storedAnonymousId ?? uuid();
  const anonymousWrite = storedAnonymousId
    ? { ok: true }
    : writeCookie(ANONYMOUS_COOKIE, anonymousId, { maxAge: YEAR });
  const ephemeral = !anonymousWrite.ok;

  const now = Date.now();
  const storedSession = Number(readCookie(SESSION_COOKIE));
  const sessionStarted =
    Number.isFinite(storedSession) && now - storedSession <= SESSION_WINDOW
      ? storedSession
      : now;
  writeCookie(SESSION_COOKIE, String(sessionStarted), { maxAge: SESSION_MAX_AGE });

  let userId = readCookie(USER_COOKIE);

  const identity: Identity = {
    anonymousId,
    get userId() {
      return userId;
    },
    sessionStarted,
    ephemeral,
    touchSession() {
      writeCookie(SESSION_COOKIE, String(sessionStarted), { maxAge: SESSION_MAX_AGE });
    },
    identify(nextUserId: string) {
      identity.setUserId(nextUserId);
    },
    setUserId(nextUserId: string) {
      userId = nextUserId;
      writeCookie(USER_COOKIE, nextUserId, { maxAge: YEAR });
    },
    eventContext() {
      return {
        ...pageContext(),
        ...(ephemeral ? { anonymousIdScope: "page" } : {}),
      };
    },
    metricAttributes() {
      return {
        anonymousId,
        path:
          typeof location === "undefined" ? undefined : new URL(location.href).pathname,
        ...(userId ? { userId } : {}),
        ...(ephemeral ? { anonymousIdScope: "page" } : {}),
      };
    },
  };
  return identity;
}
