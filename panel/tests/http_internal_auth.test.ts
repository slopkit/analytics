import { describe, expect, test } from "bun:test";
import { startPanelHttp, type PanelState } from "../src/http.ts";

function startWithPendingBoot(internalToken: string) {
  let resolveBoot!: (value: { state: PanelState; ui: { dist: string } }) => void;
  const boot = new Promise<{ state: PanelState; ui: { dist: string } }>((resolve) => {
    resolveBoot = resolve;
  });
  const http = startPanelHttp(
    { httpHost: "127.0.0.1", httpPort: 0, internalToken },
    boot,
  );
  return {
    url: http.url,
    async close() {
      resolveBoot({ state: {} as PanelState, ui: { dist: "/tmp/missing-panel-dist" } });
      http.stop();
    },
  };
}

describe("panel /internal/ guard", () => {
  test("rejects every /internal/ path with the same 401 for a missing or wrong header", async () => {
    const panel = startWithPendingBoot("test-secret");
    try {
      const cases: [string, string | undefined][] = [
        ["/internal/notify", undefined],
        ["/internal/notify", ""],
        ["/internal/notify", "wrong"],
        ["/internal/notify", "test-secre"],
        ["/internal/notify", "test-secret-longer"],
        ["/internal/repo-pull", undefined],
        ["/internal/unknown", undefined],
        ["/internal/unknown", "wrong"],
      ];
      for (const [path, token] of cases) {
        const headers = token === undefined ? undefined : { "X-Internal-Token": token };
        const res = await fetch(`${panel.url}${path}`, { method: "POST", headers });
        expect(res.status).toBe(401);
        expect(await res.text()).toBe("unauthorized");
      }
    } finally {
      await panel.close();
    }
  });

  test("lets the correct header reach the route", async () => {
    const panel = startWithPendingBoot("test-secret");
    try {
      const res = await fetch(`${panel.url}/internal/notify`, {
        method: "POST",
        headers: { "X-Internal-Token": "test-secret" },
      });
      expect(res.status).toBe(503);
      expect(await res.text()).toBe("starting");
    } finally {
      await panel.close();
    }
  });

  test("fails closed when no secret is configured, while /health stays open", async () => {
    for (const token of ["", undefined as unknown as string]) {
      const panel = startWithPendingBoot(token);
      try {
        const res = await fetch(`${panel.url}/internal/notify`, {
          method: "POST",
          headers: { "X-Internal-Token": "anything" },
        });
        expect(res.status).toBe(401);
        expect(await res.text()).toBe("unauthorized");
        const health = await fetch(`${panel.url}/health`);
        expect(health.status).toBe(200);
        expect(await health.text()).toBe("ok");
      } finally {
        await panel.close();
      }
    }
  });

  test("keeps non-internal routes open while the panel boots", async () => {
    const panel = startWithPendingBoot("test-secret");
    try {
      const res = await fetch(`${panel.url}/api/cache/refresh`, { method: "POST" });
      expect(res.status).toBe(503);
      expect(await res.text()).toBe("starting");
    } finally {
      await panel.close();
    }
  });
});
