import { BlockList, isIP } from "node:net";

export type ClientInfo = { ip?: string; country?: string };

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

/** Parses "203.0.113.9, 2001:db8:1::/64" into a list `ignoresIp` can check. */
export function parseIpList(raw: string | undefined, name: string): BlockList {
  const list = new BlockList();
  for (const entry of (raw ?? "").split(",").map((part) => part.trim()).filter(Boolean)) {
    const [address = "", prefix, extra] = entry.split("/");
    const family = isIP(address);
    const bits = family === 4 ? 32 : 128;
    const length = prefix === undefined ? bits : /^\d{1,3}$/.test(prefix) ? Number(prefix) : NaN;
    if (!family || extra !== undefined || !(length >= 0 && length <= bits)) {
      throw new Error(`${name}: "${entry}" is not an IP address or CIDR range`);
    }
    list.addSubnet(address, length, family === 4 ? "ipv4" : "ipv6");
  }
  return list;
}

export function ignoresIp(list: BlockList, ip: string | undefined): boolean {
  return ip !== undefined && list.check(ip, isIP(ip) === 6 ? "ipv6" : "ipv4");
}

export type ClientInfoOptions = {
  // Read the address and country from request headers. Off: the socket peer.
  trustProxy: boolean;
  // Header holding the visitor's address. For a list such as X-Forwarded-For
  // the last entry is used: it is the one the nearest proxy added, while the
  // entries before it can be written by the client.
  ipHeader: string;
  // Header holding the visitor's two-letter country. Empty: no country.
  countryHeader: string;
};

// The address the request came from, and the country the edge reports for it.
// Header values are only believed when the deployment says a proxy it controls
// sets them; any caller can send them otherwise.
export function clientInfo(
  headers: Headers,
  peer: string | undefined,
  opts: ClientInfoOptions,
): ClientInfo {
  let ip: string | undefined;
  let country: string | undefined;
  if (opts.trustProxy) {
    const raw = opts.ipHeader ? headers.get(opts.ipHeader) : null;
    ip = normalizeIp(raw?.split(",").pop());
    country = opts.countryHeader ? normalizeCountry(headers.get(opts.countryHeader)) : undefined;
  }
  ip ??= normalizeIp(peer);
  return { ...(ip ? { ip } : {}), ...(country ? { country } : {}) };
}

// The client cannot vouch for its own address, so these keys are always
// replaced with what the collector saw. An event from the web SDK's cookieless
// mode carries `cookieless: true` and gets no address. The marker stays in the
// stored context, so an upstream collector does not stamp a relayed copy either.
export function stampContext(context: unknown, info: ClientInfo): Record<string, unknown> {
  const base =
    context && typeof context === "object" && !Array.isArray(context)
      ? { ...(context as Record<string, unknown>) }
      : {};
  delete base.ip;
  delete base.country;
  const { ip, ...rest } = info;
  return { ...base, ...(ip && base.cookieless !== true ? { ip } : {}), ...rest };
}
