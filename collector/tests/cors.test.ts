import { describe, expect, test } from "bun:test";
import { startCollector } from "./helpers.ts";

const CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "GET, POST, OPTIONS",
  "access-control-allow-headers": "authorization, content-type",
};

function expectCors(res: Response) {
  expect(res.headers.get("access-control-allow-origin")).toBe(
    CORS["access-control-allow-origin"],
  );
  expect(res.headers.get("access-control-allow-methods")).toBe(
    CORS["access-control-allow-methods"],
  );
  expect(res.headers.get("access-control-allow-headers")).toBe(
    CORS["access-control-allow-headers"],
  );
}

describe("ingest CORS", () => {
  test("OPTIONS /v1/track is 204 without a write key when the map is set", async () => {
    await startCollector(
      { COLLECTOR_WRITE_KEYS: "roast:sk_roast" },
      async ({ url }) => {
        const res = await fetch(`${url}/v1/track`, {
          method: "OPTIONS",
          headers: {
            origin: "http://localhost:5173",
            "access-control-request-method": "POST",
            "access-control-request-headers": "authorization, content-type",
          },
        });
        expect(res.status).toBe(204);
        expectCors(res);
        expect(res.headers.get("access-control-max-age")).toBe("86400");
      },
    );
  });

  test("GET /health and POST /v1/track with Origin include CORS", async () => {
    await startCollector({}, async ({ url }) => {
      const health = await fetch(`${url}/health`, {
        headers: { origin: "http://localhost:5173" },
      });
      expect(health.status).toBe(200);
      expectCors(health);
      expect(health.headers.has("access-control-max-age")).toBe(false);

      const posted = await fetch(`${url}/v1/track`, {
        method: "POST",
        headers: {
          origin: "http://localhost:5173",
          "content-type": "application/json",
        },
        body: JSON.stringify({
          type: "track",
          event: "Signed Up",
          userId: "u1",
        }),
      });
      expect(posted.status).toBe(200);
      expectCors(posted);
      expect(posted.headers.has("access-control-max-age")).toBe(false);
    });
  });
});
