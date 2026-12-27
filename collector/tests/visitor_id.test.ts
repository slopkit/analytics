import { describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ignoresIp, parseIpList } from "../src/client_info.ts";
import { loadConfig } from "../src/config.ts";
import { relayOnce } from "../src/relay.ts";
import { DailySalt, openSalt, stampEvent, stampMetric, visitorId } from "../src/visitor_id.ts";
import { startCollector } from "./helpers.ts";

function withDir(fn: (dir: string) => void) {
  const dir = mkdtempSync(join(tmpdir(), "pa-salt-"));
  try {
    fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

describe("daily salt", () => {
  test("lasts for the UTC day, survives a restart, and is then replaced on disk", () => {
    withDir((dir) => {
      const path = join(dir, "collector.duckdb.salt");
      let now = new Date("2026-12-27T00:00:01Z");
      const clock = () => now;
      const salt = new DailySalt(path, clock);
      const first = salt.current().toString("hex");
      expect(first).toMatch(/^[0-9a-f]{64}$/);
      expect(statSync(path).mode & 0o777).toBe(0o600);

      now = new Date("2026-12-27T23:59:59Z");
      expect(salt.current().toString("hex")).toBe(first);
      expect(new DailySalt(path, clock).current().toString("hex")).toBe(first);

      now = new Date("2026-12-28T00:00:00Z");
      const second = salt.current().toString("hex");
      expect(second).not.toBe(first);
      expect(readFileSync(path, "utf8")).toContain(second);
      expect(readFileSync(path, "utf8")).not.toContain(first);
      expect(statSync(path).mode & 0o777).toBe(0o600);
    });
  });

  test("a collector that starts on a later day deletes the salt it finds", () => {
    withDir((dir) => {
      const path = join(dir, "salt");
      const old = new DailySalt(path, () => new Date("2026-12-20T10:00:00Z")).current().toString("hex");
      new DailySalt(path, () => new Date("2026-12-27T10:00:00Z"));
      expect(readFileSync(path, "utf8")).not.toContain(old);
    });
  });

  test("the timer replaces the salt without any traffic", async () => {
    const dir = mkdtempSync(join(tmpdir(), "pa-salt-"));
    let now = new Date("2026-12-27T23:59:59Z");
    const path = join(dir, "salt");
    const salt = new DailySalt(path, () => now);
    const before = readFileSync(path, "utf8");
    const stop = salt.startRotation(5);
    try {
      now = new Date("2026-12-28T00:00:00Z");
      await Bun.sleep(50);
      expect(readFileSync(path, "utf8")).not.toBe(before);
    } finally {
      stop();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("COLLECTOR_SALT_PATH moves the salt away from the database and deletes the one there", () => {
    withDir((dir) => {
      const COLLECTOR_DUCKDB_PATH = join(dir, "collector.duckdb");
      const beside = `${COLLECTOR_DUCKDB_PATH}.salt`;
      openSalt(loadConfig({ COLLECTOR_DUCKDB_PATH }));
      expect(existsSync(beside)).toBe(true);

      const elsewhere = join(dir, "visitor.salt");
      openSalt(loadConfig({ COLLECTOR_DUCKDB_PATH, COLLECTOR_SALT_PATH: elsewhere }));
      expect(existsSync(elsewhere)).toBe(true);
      expect(existsSync(beside)).toBe(false);
    });
    expect(loadConfig({ COLLECTOR_DUCKDB_PATH: ":memory:" }).saltPath).toBeUndefined();
  });

  test("a damaged file is replaced", () => {
    withDir((dir) => {
      const path = join(dir, "salt");
      const day = "2026-12-27";
      for (const broken of ["", "{", `{"day":"${day}","salt":"abcd"}`, `{"day":"${day}"}`]) {
        writeFileSync(path, broken);
        expect(new DailySalt(path, () => new Date(`${day}T10:00:00Z`)).current()).toHaveLength(32);
        expect(readFileSync(path, "utf8")).toMatch(/"salt":"[0-9a-f]{64}"/);
      }
    });
  });
});

describe("visitor id", () => {
  const salt = Buffer.alloc(32, 1);
  const visitor = { instance: "slopkit", ip: "203.0.113.9", userAgent: "UA" };
  const id = visitorId(salt, visitor);

  test("depends on the salt, instance, address and user agent, and on nothing else", () => {
    expect(id).toMatch(/^[0-9a-f]{32}$/);
    expect(visitorId(Buffer.alloc(32, 1), { ...visitor })).toBe(id);
    const others = [
      visitorId(Buffer.alloc(32, 2), visitor),
      visitorId(salt, { ...visitor, instance: "roast" }),
      visitorId(salt, { ...visitor, ip: "203.0.113.90" }),
      visitorId(salt, { ...visitor, userAgent: "UB" }),
      // Fields do not run into each other.
      visitorId(salt, { ...visitor, ip: "203.0.113.9U", userAgent: "A" }),
    ];
    expect(new Set([id, ...others]).size).toBe(others.length + 1);
  });

  test("replaces only the page-load id of a cookieless event or metric", () => {
    const daily = () => "daily";
    const page = { cookieless: true, anonymousIdScope: "page" };
    expect(stampEvent({ anonymous_id: "a1", context: page }, {}, daily)).toEqual({
      anonymous_id: "daily",
      context: { cookieless: true, anonymousIdScope: "day" },
    });
    expect(stampMetric({ attributes: { ...page, anonymousId: "a1", path: "/" } }, daily)).toEqual({
      attributes: { cookieless: true, anonymousIdScope: "day", anonymousId: "daily", path: "/" },
    });
    for (const bag of [
      {},
      { cookieless: true },
      { cookieless: true, anonymousIdScope: "day" },
      { cookieless: "true", anonymousIdScope: "page" },
      // Cookies are on but the browser blocks them.
      { anonymousIdScope: "page" },
    ]) {
      expect(stampEvent({ anonymous_id: "a1", context: bag }, {}, daily).anonymous_id).toBe("a1");
      expect(stampMetric({ attributes: bag }, daily).attributes).toEqual(bag);
    }
    // No address, no daily id.
    expect(stampEvent({ anonymous_id: "a1", context: page }, {}, () => undefined)).toEqual({
      anonymous_id: "a1",
      context: page,
    });
  });
});

describe("cookieless ingest", () => {
  const env = { COLLECTOR_TRUST_PROXY: "1" };
  const post = (url: string, path: string, body: unknown, ip: string, userAgent = "UA") =>
    fetch(`${url}${path}`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-forwarded-for": ip, "user-agent": userAgent },
      body: JSON.stringify(body),
    });
  let load = 0;
  const cookieless = () => ({ cookieless: true, anonymousIdScope: "page" });
  // Every call is a new page load, so the SDK sends a new id.
  const page = (path: string) => ({
    type: "page",
    anonymousId: `load-${load++}`,
    context: { ...cookieless(), page: { path } },
  });
  const metric = (path: string) => ({
    name: "web.engagement.ms",
    value: 1,
    attributes: { ...cookieless(), anonymousId: `load-${load++}`, path },
  });

  test("page loads of one visitor share an id, in events, metrics and the relay", async () => {
    await startCollector(env, async (local) => {
      const [ann, bob] = ["203.0.113.9", "198.51.100.7"];
      await post(local.url, "/v1/batch", { batch: [page("/a"), page("/b")] }, ann);
      await post(local.url, "/v1/page", page("/c"), ann);
      await post(local.url, "/v1/page", page("/a"), ann, "Other browser");
      await post(local.url, "/v1/page", page("/a"), bob);
      await post(local.url, "/v1/metrics", { metrics: [metric("/a")] }, ann);

      const events = `
        SELECT anonymous_id AS id, count(*)::INT AS views,
               any_value(variant_extract(context, 'anonymousIdScope')::VARCHAR) AS scope
        FROM events GROUP BY ALL ORDER BY views DESC, id
      `;
      const metrics = "SELECT variant_extract(attributes, 'anonymousId')::VARCHAR AS id FROM metrics";
      const rows = async (db: typeof local.db, sql: string) =>
        (await db.connection.runAndReadAll(sql)).getRowObjectsJS();

      const stored = await rows(local.db, events);
      expect(stored.map(({ views, scope }) => ({ views, scope }))).toEqual([
        { views: 3, scope: "day" },
        { views: 1, scope: "day" },
        { views: 1, scope: "day" },
      ]);
      expect(await rows(local.db, metrics)).toEqual([{ id: stored[0]!.id }]);

      const saltFile = readFileSync(`${local.cfg.duckdbPath}.salt`, "utf8");
      const salt = JSON.parse(saltFile).salt as string;
      for (const table of ["events", "metrics", "relay_outbox"]) {
        const all = JSON.stringify(await rows(local.db, `SELECT to_json(t)::VARCHAR AS row FROM ${table} t`));
        for (const secret of [ann, bob, salt, "load-"]) expect(all).not.toContain(secret);
      }

      // The upstream collector sees one address, the relaying collector's, and
      // must not merge everyone into one visitor.
      await startCollector({}, async (upstream) => {
        await relayOnce({
          connection: local.db.connection,
          upstreamUrl: upstream.url,
          writeKey: "",
          optOut: false,
        });
        expect(await rows(upstream.db, events)).toEqual(stored);
        expect(await rows(upstream.db, metrics)).toEqual([{ id: stored[0]!.id }]);
      });
    });
  });

  test("an ignored address stores no cookieless visit, and everything else", async () => {
    await startCollector({ ...env, COLLECTOR_IGNORE_IPS: "203.0.113.9, 2001:db8:1::/64" }, async ({ url, db }) => {
      for (const ip of ["203.0.113.9", "2001:db8:1::77", "198.51.100.7"]) {
        const sent = [
          await post(url, "/v1/page", page(`/single/${ip}`), ip),
          await post(url, "/v1/batch", { batch: [page(`/batch/${ip}`), { type: "track", event: "Server", userId: "u" }] }, ip),
          await post(url, "/v1/metrics", { metrics: [metric(`/${ip}`), { name: "server.ms", value: 1 }] }, ip),
        ];
        for (const res of sent) {
          expect(res.status).toBe(200);
          expect(await res.json()).toEqual({ success: true });
        }
      }
      const count = async (sql: string) =>
        Number((await db.connection.runAndReadAll(`SELECT count(*)::INT AS n FROM ${sql}`)).getRowObjectsJS()[0]!.n);
      expect(await count("events WHERE type = 'page'")).toBe(2);
      expect(await count("events WHERE event = 'Server'")).toBe(3);
      expect(await count("metrics WHERE name = 'web.engagement.ms'")).toBe(1);
      expect(await count("metrics WHERE name = 'server.ms'")).toBe(3);
    });
  });
});

describe("COLLECTOR_IGNORE_IPS", () => {
  test("matches addresses and ranges", () => {
    const list = parseIpList(" 203.0.113.9 ,10.0.0.0/8, 2001:db8::/32,", "X");
    for (const ip of ["203.0.113.9", "10.200.1.1", "2001:db8:ffff::1"]) expect(ignoresIp(list, ip)).toBe(true);
    for (const ip of ["203.0.113.8", "11.0.0.1", "2001:db9::1", undefined]) expect(ignoresIp(list, ip)).toBe(false);
    expect(ignoresIp(parseIpList(undefined, "X"), "203.0.113.9")).toBe(false);
  });

  test("a bad entry stops the start and names itself", () => {
    for (const bad of ["home", "203.0.113.9/33", "203.0.113.9/", "203.0.113.9/24/1", "2001:db8::/129"]) {
      expect(() => loadConfig({ COLLECTOR_IGNORE_IPS: bad })).toThrow(`COLLECTOR_IGNORE_IPS: "${bad}"`);
    }
  });
});
