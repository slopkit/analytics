import { isIP } from "node:net";

export type ClientInfo = { ip?: string; country?: string };

// Country headers set by the edge in front of the collector. They are only
// read when the proxy is trusted, because any caller can send them otherwise.
const COUNTRY_HEADERS = [
  "cf-ipcountry",
  "cloudfront-viewer-country",
  "x-vercel-ip-country",
  "x-country-code",
];

const FORWARDED_HEADERS = ["cf-connecting-ip", "x-real-ip", "x-forwarded-for"];

// "XX" is Cloudflare's "unknown" and "T1" its Tor marker. Neither is a country.
const NOT_A_COUNTRY = new Set(["XX", "T1"]);

export function normalizeIp(raw: string | null | undefined): string | undefined {
  let value = (raw ?? "").trim();
  if (!value) return;
  const bracketed = value.match(/^\[([^\]]+)\](?::\d+)?$/);
  if (bracketed) value = bracketed[1]!;
  else if (/^\d{1,3}(?:\.\d{1,3}){3}:\d+$/.test(value)) value = value.slice(0, value.lastIndexOf(":"));
  if (value.toLowerCase().startsWith("::ffff:") && isIP(value.slice(7)) === 4) value = value.slice(7);
  return isIP(value) ? value.toLowerCase() : undefined;
}

export function normalizeCountry(raw: string | null | undefined): string | undefined {
  const value = (raw ?? "").trim().toUpperCase();
  return /^[A-Z]{2}$/.test(value) && !NOT_A_COUNTRY.has(value) ? value : undefined;
}

// The address the request came from. Behind a trusted proxy it is the first
// hop of the forwarding header; otherwise it is the socket peer.
export function clientInfo(
  headers: Headers,
  peer: string | undefined,
  trustProxy: boolean,
): ClientInfo {
  let ip: string | undefined;
  let country: string | undefined;
  if (trustProxy) {
    for (const name of FORWARDED_HEADERS) {
      ip = normalizeIp(headers.get(name)?.split(",")[0]);
      if (ip) break;
    }
    for (const name of COUNTRY_HEADERS) {
      country = normalizeCountry(headers.get(name));
      if (country) break;
    }
  }
  ip ??= normalizeIp(peer);
  return { ...(ip ? { ip } : {}), ...(country ? { country } : {}) };
}

// The client cannot vouch for its own address, so these keys are always
// replaced with what the collector saw.
export function stampContext(context: unknown, info: ClientInfo): Record<string, unknown> {
  const base =
    context && typeof context === "object" && !Array.isArray(context)
      ? { ...(context as Record<string, unknown>) }
      : {};
  delete base.ip;
  delete base.country;
  return { ...base, ...info };
}
