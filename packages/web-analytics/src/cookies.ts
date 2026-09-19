type CookieOptions = {
  maxAge: number;
};

function available(): boolean {
  return typeof document !== "undefined";
}

export function readCookie(name: string): string | undefined {
  if (!available()) return undefined;
  const prefix = `${encodeURIComponent(name)}=`;
  const part = document.cookie
    .split("; ")
    .find((cookie) => cookie.startsWith(prefix));
  if (!part) return undefined;
  return decodeURIComponent(part.slice(prefix.length));
}

export function writeCookie(
  name: string,
  value: string,
  options: CookieOptions,
): { ok: boolean } {
  if (!available()) return { ok: false };
  let cookie = `${encodeURIComponent(name)}=${encodeURIComponent(value)}; Path=/; SameSite=Lax; Max-Age=${options.maxAge}`;
  if (typeof location !== "undefined" && location.protocol === "https:") {
    cookie += "; Secure";
  }
  document.cookie = cookie;
  return { ok: readCookie(name) === value };
}
