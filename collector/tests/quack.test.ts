import { describe, expect, test } from "bun:test";
import { loadConfig } from "../src/config";
import {
  quackHttpOrigin,
  quackServeSql,
  shouldProxyQuack,
} from "../src/quack";
import { startCollector } from "./helpers";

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

  test("denies a product token from reading the main schema", async () => {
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
          COLLECTOR_QUACK_URI: `quack:127.0.0.1:${quack.port}`,
          COLLECTOR_QUACK_PROXY: "1",
          COLLECTOR_QUACK_TOKENS: "roast:tok_roast",
        },
        async ({ url }) => {
          const res = await fetch(`${url}/query`, {
            method: "POST",
            headers: {
              "content-type": "text/plain",
              "x-quack-token": "tok_roast",
            },
            body: "SELECT * FROM main.events",
          });
          expect(res.status).toBe(403);
        },
      );
    } finally {
      quack.stop();
    }
  });

  test("rejects missing and unknown proxy tokens", async () => {
    await startCollector(
      {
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
