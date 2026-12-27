import { expect, test } from "bun:test";
import { isSpaPath } from "../src/spa_path.ts";

test("serves the shell for home, system pages, and every /p report", () => {
  for (const path of ["/", "/events", "/metrics", "/infer", "/cache", "/p", "/p/kpis", "/p/lalala/report"]) {
    expect(isSpaPath(path)).toBe(true);
  }
});

test("does not treat /index or APIs as the shell", () => {
  for (const path of ["/index", "/api/cache/events_daily", "/assets/x.js", "/health"]) {
    expect(isSpaPath(path)).toBe(false);
  }
});
