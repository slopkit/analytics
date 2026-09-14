import type { DuckDBConnection } from "@duckdb/node-api";

export function quackNeedsRemoteBind(uri: string): boolean {
  const host = uri.replace(/^quack:/, "").split(":")[0] ?? "";
  return host !== "localhost" && host !== "127.0.0.1" && host !== "::1";
}

export function quackServeSql(uri: string): string {
  const escaped = uri.replace(/'/g, "''");
  if (quackNeedsRemoteBind(uri)) {
    return `CALL quack_serve('${escaped}', token := $1, allow_other_hostname := true)`;
  }
  return `CALL quack_serve('${escaped}', token := $1)`;
}

export function quackHttpOrigin(uri: string): string {
  const rest = uri.replace(/^quack:/, "");
  const segs = rest.split(":");
  const last = segs[segs.length - 1] ?? "";
  if (segs.length >= 2 && /^\d+$/.test(last)) {
    return `http://${segs.slice(0, -1).join(":")}:${last}`;
  }
  return `http://${rest}:9494`;
}

export function shouldProxyQuack(pathname: string, proxyEnabled: boolean): boolean {
  if (!proxyEnabled) return false;
  if (pathname === "/health") return false;
  if (pathname === "/v1" || pathname.startsWith("/v1/")) return false;
  return true;
}

export async function proxyQuack(req: Request, quackUri: string): Promise<Response> {
  const url = new URL(req.url);
  const origin = quackHttpOrigin(quackUri);
  const dest = `${origin}${url.pathname}${url.search}`;
  const headers = new Headers(req.headers);
  headers.set("host", new URL(origin).host);
  const init: RequestInit & { duplex?: "half" } = {
    method: req.method,
    headers,
  };
  if (req.method !== "GET" && req.method !== "HEAD") {
    init.body = req.body;
    init.duplex = "half";
  }
  return fetch(dest, init);
}

export async function startQuack(
  connection: DuckDBConnection,
  token: string,
  uri = "quack:localhost",
) {
  try {
    await connection.run("LOAD quack");
  } catch {
    try {
      await connection.run("INSTALL quack; LOAD quack");
    } catch {
      return;
    }
  }
  const stmt = await connection.prepare(quackServeSql(uri));
  stmt.bindVarchar(1, token);
  await stmt.run();
}
