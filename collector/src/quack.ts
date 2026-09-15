import type { DuckDBConnection } from "@duckdb/node-api";
import { allowQuackSql, stripQuackSqlComments } from "./instance";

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

export function tokenFromQuackRequest(req: Request): string | null {
  const authorization = req.headers.get("authorization");
  if (authorization) {
    const basic = authorization.match(/^Basic\s+(.+)$/i);
    if (basic) {
      const decoded = Buffer.from(basic[1], "base64").toString("utf8");
      return decoded.includes(":") ? decoded.slice(0, decoded.indexOf(":")) : decoded;
    }
    const bearer = authorization.match(/^Bearer\s+(.+)$/i);
    if (bearer) return bearer[1];
  }
  const queryToken = new URL(req.url).searchParams.get("token");
  return queryToken ?? req.headers.get("x-quack-token");
}

export async function proxyQuack(
  req: Request,
  quackUri: string,
  opts?: {
    instance: string;
    knownInstances: string[];
    instanceByQuackToken?: Map<string, string>;
    servedToken: string;
  },
): Promise<Response> {
  const tokenMap = opts?.instanceByQuackToken;
  const token = tokenFromQuackRequest(req);
  const tokenInstance = tokenMap?.get(token ?? "");
  if (tokenMap && tokenMap.size > 0 && !tokenInstance) {
    return new Response("unauthorized", { status: 401 });
  }
  const url = new URL(req.url);
  const origin = quackHttpOrigin(quackUri);
  const headers = new Headers(req.headers);
  if (tokenMap && tokenMap.size > 0 && tokenInstance && opts) {
    const authorization = req.headers.get("authorization");
    headers.delete("authorization");
    headers.delete("x-quack-token");
    url.searchParams.delete("token");
    if (/^Basic\s+/i.test(authorization ?? "")) {
      headers.set(
        "authorization",
        `Basic ${Buffer.from(`${opts.servedToken}:`).toString("base64")}`,
      );
    } else if (/^Bearer\s+/i.test(authorization ?? "")) {
      headers.set("authorization", `Bearer ${opts.servedToken}`);
    } else if (new URL(req.url).searchParams.has("token")) {
      url.searchParams.set("token", opts.servedToken);
    } else {
      headers.set("x-quack-token", opts.servedToken);
    }
  }
  const dest = `${origin}${url.pathname}${url.search}`;
  headers.set("host", new URL(origin).host);
  const init: RequestInit & { duplex?: "half" } = {
    method: req.method,
    headers,
  };
  if (req.method !== "GET" && req.method !== "HEAD") {
    const body = await req.arrayBuffer();
    const contentType = req.headers.get("content-type")?.toLowerCase() ?? "";
    const isBinary = contentType.includes("application/duckdb") ||
      contentType.includes("application/octet-stream");
    if (!isBinary) {
      let text: string;
      try {
        text = new TextDecoder("utf-8", { fatal: true }).decode(body);
      } catch {
        text = "";
      }
      if (text) {
        const sql = stripQuackSqlComments(text);
        const trimmed = sql.trim();
        if (
          (trimmed.startsWith("(") || /^[A-Za-z]/.test(trimmed)) &&
          opts && !allowQuackSql(sql, tokenInstance ?? opts.instance, opts.knownInstances)
        ) {
          return new Response("forbidden", { status: 403 });
        }
      } else if (tokenMap && !tokenInstance) {
        return new Response("unauthorized", { status: 401 });
      }
    }
    init.body = body;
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
