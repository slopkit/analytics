type CookieOptions = {
  maxAge: number;
};

/** Where identity and session values live. */
export type IdentityStore = {
  read(name: string): string | undefined;
  write(name: string, value: string, options: CookieOptions): { ok: boolean };
};

function available(): boolean {
  return typeof document !== "undefined";
}

function readCookie(name: string): string | undefined {
  if (!available()) return undefined;
  try {
    const prefix = `${encodeURIComponent(name)}=`;
    const part = document.cookie
      .split(";")
      .map((cookie) => cookie.trim())
      .find((cookie) => cookie.startsWith(prefix));
    if (!part) return undefined;
    return decodeURIComponent(part.slice(prefix.length));
  } catch {
    return undefined;
  }
}

function writeCookie(
  name: string,
  value: string,
  options: CookieOptions,
): { ok: boolean } {
  if (!available()) return { ok: false };
  let cookie = `${encodeURIComponent(name)}=${encodeURIComponent(value)}; Path=/; SameSite=Lax; Max-Age=${options.maxAge}`;
  if (typeof location !== "undefined" && location.protocol === "https:") {
    cookie += "; Secure";
  }
  try {
    document.cookie = cookie;
    return { ok: readCookie(name) === value };
  } catch {
    return { ok: false };
  }
}

export const cookieStore: IdentityStore = { read: readCookie, write: writeCookie };

/** Keeps values for this page load and never touches `document.cookie`. */
export function memoryStore(): IdentityStore {
  const values = new Map<string, string>();
  return {
    read: (name) => values.get(name),
    write(name, value) {
      values.set(name, value);
      return { ok: true };
    },
  };
}
