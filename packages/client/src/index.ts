export function createClient(opts: { host: string; writeKey?: string }) {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (opts.writeKey) {
    headers.authorization = `Basic ${Buffer.from(`${opts.writeKey}:`).toString("base64")}`;
  }
  async function post(path: string, body: unknown) {
    const res = await fetch(`${opts.host}${path}`, {
      method: "POST",
      headers,
      body: JSON.stringify(body),
    });
    if (!res.ok) throw new Error(`${path} ${res.status}`);
    return res.json();
  }
  return {
    track: (body: Record<string, unknown>) => post("/v1/track", { type: "track", ...body }),
    identify: (body: Record<string, unknown>) => post("/v1/identify", { type: "identify", ...body }),
    page: (body: Record<string, unknown>) => post("/v1/page", { type: "page", ...body }),
    screen: (body: Record<string, unknown>) => post("/v1/screen", { type: "screen", ...body }),
    group: (body: Record<string, unknown>) => post("/v1/group", { type: "group", ...body }),
    alias: (body: Record<string, unknown>) => post("/v1/alias", { type: "alias", ...body }),
    metrics: (body: Record<string, unknown>) => post("/v1/metrics", body),
  };
}
