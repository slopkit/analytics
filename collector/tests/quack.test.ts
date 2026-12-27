import { describe, expect, test } from "bun:test";
import { loadConfig } from "../src/config.ts";
import {
  quackHttpOrigin,
  quackServeSql,
  shouldProxyQuack,
  tokenFromQuackRequest,
} from "../src/quack.ts";
import { startCollector } from "./helpers.ts";

describe("collector quack config", () => {
  test("defaults to localhost Quack without HTTP proxy", () => {
    const cfg = loadConfig({});
    expect(cfg.quackUri).toBe("quack:localhost");
    expect(cfg.quackProxy).toBe(false);
  });

  test("reads COLLECTOR_QUACK_URI and COLLECTOR_QUACK_PROXY", () => {
    const cfg = loadConfig({
      COLLECTOR_QUACK_URI: "quack:127.0.0.1",
      COLLECTOR_QUACK_PROXY: "1",
    });
    expect(cfg.quackUri).toBe("quack:127.0.0.1");
    expect(cfg.quackProxy).toBe(true);
  });
});

describe("quack serve sql", () => {
  test("localhost bind omits allow_other_hostname", () => {
    expect(quackServeSql("quack:localhost")).toBe(
      "CALL quack_serve('quack:localhost', token := $1)",
    );
    expect(quackServeSql("quack:127.0.0.1")).toBe(
      "CALL quack_serve('quack:127.0.0.1', token := $1)",
    );
  });

  test("non-local bind sets allow_other_hostname", () => {
    expect(quackServeSql("quack:0.0.0.0")).toBe(
      "CALL quack_serve('quack:0.0.0.0', token := $1, allow_other_hostname := true)",
    );
  });
});

describe("quack http origin", () => {
  test("defaults missing port to 9494", () => {
    expect(quackHttpOrigin("quack:localhost")).toBe("http://localhost:9494");
    expect(quackHttpOrigin("quack:127.0.0.1")).toBe("http://127.0.0.1:9494");
  });

  test("keeps an explicit port", () => {
    expect(quackHttpOrigin("quack:127.0.0.1:9494")).toBe("http://127.0.0.1:9494");
  });
});

describe("shouldProxyQuack", () => {
  test("leaves health and ingest on the collector", () => {
    expect(shouldProxyQuack("/health", true)).toBe(false);
    expect(shouldProxyQuack("/v1", true)).toBe(false);
    expect(shouldProxyQuack("/v1/track", true)).toBe(false);
  });

  test("forwards other paths only when the proxy is on", () => {
    expect(shouldProxyQuack("/", true)).toBe(true);
    expect(shouldProxyQuack("/rpc", true)).toBe(true);
    expect(shouldProxyQuack("/", false)).toBe(false);
  });
});

describe("tokenFromQuackRequest", () => {
  test("accepts Basic, Bearer, query, and x-quack-token credentials", () => {
    const basic = Buffer.from("tok_basic:").toString("base64");
    expect(
      tokenFromQuackRequest(new Request("http://collector/query", {
        headers: { authorization: `Basic ${basic}` },
      })),
    ).toBe("tok_basic");
    expect(
      tokenFromQuackRequest(new Request("http://collector/query", {
        headers: { authorization: "Bearer tok_bearer" },
      })),
    ).toBe("tok_bearer");
    expect(tokenFromQuackRequest(new Request("http://collector/query?token=tok_query"))).toBe(
      "tok_query",
    );
    expect(
      tokenFromQuackRequest(new Request("http://collector/query", {
        headers: { "x-quack-token": "tok_header" },
      })),
    ).toBe("tok_header");
  });
});

describe("collector quack proxy", () => {
  test("forwards non-ingest traffic to the Quack listen origin", async () => {
    const quack = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch(req) {
        const url = new URL(req.url);
        return Response.json({
          path: url.pathname,
          host: req.headers.get("host"),
          type: req.headers.get("content-type"),
        });
      },
    });
    try {
      await startCollector(
        {
          COLLECTOR_QUACK_URI: `quack:127.0.0.1:${quack.port}`,
          COLLECTOR_QUACK_PROXY: "1",
        },
        async ({ url }) => {
          const res = await fetch(`${url}/attach`, {
            method: "POST",
            headers: {
              "content-type": "application/duckdb",
              "x-quack-token": "panel-token",
            },
            body: "duckdb-bytes",
          });
          expect(res.status).toBe(200);
          expect(await res.json()).toEqual({
            path: "/attach",
            host: `127.0.0.1:${quack.port}`,
            type: "application/duckdb",
          });
          const health = await fetch(`${url}/health`);
          expect(await health.text()).toBe("ok");
        },
      );
    } finally {
      quack.stop();
    }
  });

  test("rewrites a mapped client token to the served Quack token", async () => {
    const quack = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch(req) {
        return Response.json({
          authorization: req.headers.get("authorization"),
          token: new URL(req.url).searchParams.get("token"),
          xQuackToken: req.headers.get("x-quack-token"),
        });
      },
    });
    try {
      await startCollector(
        {
          COLLECTOR_INSTANCE: "root",
          COLLECTOR_QUACK_URI: `quack:127.0.0.1:${quack.port}`,
          COLLECTOR_QUACK_PROXY: "1",
          COLLECTOR_QUACK_TOKENS: "roast:tok_roast,root:tok_served",
        },
        async ({ url }) => {
          const res = await fetch(`${url}/attach`, {
            headers: { "x-quack-token": "tok_roast" },
          });
          expect(res.status).toBe(200);
          expect(await res.json()).toEqual({
            authorization: null,
            token: null,
            xQuackToken: "tok_served",
          });
        },
      );
    } finally {
      quack.stop();
    }
  });

  test("accepts every documented proxy token carrier", async () => {
    const quack = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch() {
        return new Response("ok");
      },
    });
    try {
      await startCollector(
        {
          COLLECTOR_INSTANCE: "root",
          COLLECTOR_QUACK_URI: `quack:127.0.0.1:${quack.port}`,
          COLLECTOR_QUACK_PROXY: "1",
          COLLECTOR_QUACK_TOKENS: "roast:tok_roast,root:tok_served",
        },
        async ({ url }) => {
          const basic = Buffer.from("tok_roast:").toString("base64");
          const requests = [
            fetch(`${url}/attach`, { headers: { authorization: `Basic ${basic}` } }),
            fetch(`${url}/attach`, { headers: { authorization: "Bearer tok_roast" } }),
            fetch(`${url}/attach?token=tok_roast`),
            fetch(`${url}/attach`, { headers: { "x-quack-token": "tok_roast" } }),
          ];
          for (const res of await Promise.all(requests)) {
            expect(res.status).toBe(200);
          }
        },
      );
    } finally {
      quack.stop();
    }
  });

  test("forwards a tokenless binary frame with the served token", async () => {
    const quack = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch(req) {
        return Response.json({
          token: new URL(req.url).searchParams.get("token"),
          type: req.headers.get("content-type"),
        });
      },
    });
    try {
      await startCollector(
        {
          COLLECTOR_INSTANCE: "roast",
          COLLECTOR_QUACK_URI: `quack:127.0.0.1:${quack.port}`,
          COLLECTOR_QUACK_PROXY: "1",
          COLLECTOR_QUACK_TOKENS: "roast:tok_served",
        },
        async ({ url }) => {
          const binary = await fetch(`${url}/quack`, {
            method: "POST",
            headers: { "content-type": "application/octet-stream" },
            body: new Uint8Array([0, 255, 1]),
          });
          expect(binary.status).toBe(200);
          expect(await binary.json()).toEqual({
            token: "tok_served",
            type: "application/octet-stream",
          });

          const text = await fetch(`${url}/query`, {
            method: "POST",
            headers: { "content-type": "text/plain" },
            body: "SELECT 1",
          });
          expect(text.status).toBe(401);
        },
      );
    } finally {
      quack.stop();
    }
  });

  test("denies a product token from reading main, root, or write-key-only instances", async () => {
    const quack = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch() {
        return new Response("should not reach Quack");
      },
    });
    try {
      await startCollector(
        {
          COLLECTOR_INSTANCE: "root",
          COLLECTOR_QUACK_URI: `quack:127.0.0.1:${quack.port}`,
          COLLECTOR_QUACK_PROXY: "1",
          COLLECTOR_QUACK_TOKENS: "roast:tok_roast,root:tok_root",
          COLLECTOR_WRITE_KEYS: "roast:sk_roast,hurl:sk_hurl",
        },
        async ({ url }) => {
          for (const schema of ["main", "root", "hurl"]) {
            const res = await fetch(`${url}/query`, {
              method: "POST",
              headers: {
                "content-type": "text/plain",
                "x-quack-token": "tok_roast",
              },
              body: `SELECT * FROM ${schema}.events`,
            });
            expect(res.status, schema).toBe(403);
          }
        },
      );
    } finally {
      quack.stop();
    }
  });

  test("rejects missing and unknown proxy tokens", async () => {
    await startCollector(
      {
        COLLECTOR_INSTANCE: "roast",
        COLLECTOR_QUACK_PROXY: "1",
        COLLECTOR_QUACK_TOKENS: "roast:tok_roast",
      },
      async ({ url }) => {
        const missing = await fetch(`${url}/query`, { method: "GET" });
        expect(missing.status).toBe(401);
        const unknown = await fetch(`${url}/query?token=tok_hurl`, { method: "GET" });
        expect(unknown.status).toBe(401);
      },
    );
  });
});
