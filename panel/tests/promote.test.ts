import { describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { DuckDBConnection } from "@duckdb/node-api";
import { openCollectorDb } from "../../collector/src/db.ts";
import { ensureInstanceSchema } from "../../collector/src/schemas.ts";
import { applyCatalogViews, loadCatalog } from "../src/catalog.ts";
import { viewName } from "../src/catalog_name.ts";
import type { PanelConfig } from "../src/config.ts";
import { bindInstanceCatalog, openPanelDb } from "../src/db.ts";
import { startPanelHttp, type PanelState } from "../src/http.ts";
import { promoteEvent, structBody, structFields } from "../src/infer.ts";

const fixtures = join(import.meta.dir, "fixtures", "catalog", "events");

const badNames = [
  'bad"quote',
  "bad name",
  "a,b",
  "a;b",
  "a--b",
  "a/*b",
  "1bad",
  "a..b",
  "_bad",
];

const badTypes = [
  "INT",
  "VARCHAR(10)",
  "STRUCT(a INT)",
  "VARCHAR[][]",
  "varchar",
  " VARCHAR",
  "VARCHAR ",
  "VARCHAR []",
  "DATE()",
];

describe("catalog field allowlist", () => {
  test("structBody rejects disallowed field names and does not echo them", () => {
    for (const name of badNames) {
      expect(() => structBody({ [name]: "VARCHAR" })).toThrow("invalid catalog field");
      try {
        structBody({ [name]: "VARCHAR" });
      } catch (err) {
        expect(err instanceof Error ? err.message : String(err)).not.toContain(name);
      }
    }
    expect(() => structBody({ field: "VARCHAR", "bad name": "VARCHAR" })).toThrow();
  });

  test("structBody rejects disallowed field types", () => {
    for (const type of badTypes) {
      expect(() => structBody({ field: type })).toThrow("invalid catalog field");
    }
  });

  test("structBody accepts the catalog shapes and quotes every identifier", () => {
    const body = structBody({
      "rig.session.count": "BIGINT",
      '"rig.pull.count"': "BIGINT",
      from: "VARCHAR",
      to: "VARCHAR",
      projects: "VARCHAR[]",
      reply: "BOOLEAN",
      ratio: "DOUBLE",
      at: "TIMESTAMP",
      day: "DATE",
    });
    expect(body).toContain('"rig.session.count" BIGINT');
    expect(body).toContain('"rig.pull.count" BIGINT');
    expect(body).toContain('"from" VARCHAR');
    expect(body).toContain('"to" VARCHAR');
    expect(body).toContain('"projects" VARCHAR[]');
    expect(body).toContain('"reply" BOOLEAN');
    expect(body).toContain('"ratio" DOUBLE');
    expect(body).toContain('"at" TIMESTAMP');
    expect(body).toContain('"day" DATE');
    expect(body).not.toContain("  rig.session.count ");
  });

  test("structFields strips .struct quoting from logical names", () => {
    expect(
      structFields(`STRUCT(
  "from" VARCHAR,
  "rig.session.count" BIGINT,
  projects VARCHAR[],
  reply BOOLEAN
)`),
    ).toEqual([
      { key: "from", type: "VARCHAR" },
      { key: "rig.session.count", type: "BIGINT" },
      { key: "projects", type: "VARCHAR[]" },
      { key: "reply", type: "BOOLEAN" },
    ]);
  });

  test("promoteEvent writes nothing when a field is rejected", async () => {
    const dir = await mkdtemp(join(tmpdir(), "pa-promote-bad-"));
    try {
      expect(() => promoteEvent(dir, "Bad Event", { "bad name": "VARCHAR" })).toThrow(
        "invalid catalog field",
      );
      expect(existsSync(join(dir, "catalog", "events", "Bad Event.struct"))).toBe(false);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

describe("catalog view SQL", () => {
  test("rejects an invalid catalog before running any statement", async () => {
    const calls: string[] = [];
    const connection = {
      async run(sql: string) {
        calls.push(sql);
      },
    } as unknown as DuckDBConnection;

    await expect(
      applyCatalogViews(connection, {
        events: new Map([
          ["Valid", "STRUCT(plan VARCHAR)"],
          ["Bad", 'STRUCT("bad name" VARCHAR)'],
        ]),
        metrics: new Map(),
      }),
    ).rejects.toThrow("invalid catalog field");
    expect(calls).toEqual([]);

    await expect(
      applyCatalogViews(connection, {
        events: new Map([["Bad Type", "STRUCT(plan VARCHAR(10))"]]),
        metrics: new Map(),
      }),
    ).rejects.toThrow("invalid catalog field");
    expect(calls).toEqual([]);
  });

  test("emits quoted identifiers and allowlisted types", async () => {
    const calls: string[] = [];
    const connection = {
      async run(sql: string) {
        calls.push(sql);
      },
    } as unknown as DuckDBConnection;

    await applyCatalogViews(connection, {
      events: new Map([
        [
          "Suggestion Status Changed",
          `STRUCT(
  "from" VARCHAR,
  projects VARCHAR[],
  "rig.session.count" BIGINT,
  reply BOOLEAN
)`,
        ],
      ]),
      metrics: new Map(),
    });

    expect(calls).toHaveLength(1);
    expect(calls[0]).toContain(
      'properties::STRUCT("from" VARCHAR, "projects" VARCHAR[], "rig.session.count" BIGINT, "reply" BOOLEAN)',
    );
  });

  test("builds views from unmodified catalog files with dotted, quoted and array fields", async () => {
    const dir = await mkdtemp(join(tmpdir(), "pa-catalog-real-"));
    const db = await openPanelDb(join(dir, "panel.duckdb"));
    try {
      const catalog = loadCatalog(join(import.meta.dir, "fixtures"));
      expect([...catalog.events.keys()].sort()).toEqual([
        "Comment Posted",
        "Suggestion Status Changed",
        "session.completed",
      ]);

      await db.connection.run(`
        CREATE TABLE events (
          event VARCHAR,
          type VARCHAR,
          properties VARIANT
        );
        CREATE TABLE metrics (
          name VARCHAR,
          attributes VARIANT
        );
      `);

      const values: Record<string, string | number | boolean | string[]> = {};
      for (const field of structFields(catalog.events.get("session.completed") ?? "")) {
        values[field.key] = field.type === "BIGINT" ? 3 : "x";
      }
      await db.connection.run(
        `INSERT INTO events VALUES ('session.completed', 'track', '${JSON.stringify(values)}'::JSON::VARIANT)`,
      );

      const suggestion: Record<string, unknown> = {};
      for (const field of structFields(catalog.events.get("Suggestion Status Changed") ?? "")) {
        if (field.key === "from") suggestion[field.key] = "open";
        else if (field.key === "to") suggestion[field.key] = "shipped";
        else if (field.type === "VARCHAR[]") suggestion[field.key] = ["slopkit/rig"];
        else if (field.type === "BIGINT") suggestion[field.key] = 2;
        else suggestion[field.key] = "x";
      }
      await db.connection.run(
        `INSERT INTO events VALUES ('Suggestion Status Changed', 'track', '${JSON.stringify(suggestion)}'::JSON::VARIANT)`,
      );

      const comment: Record<string, unknown> = {};
      for (const field of structFields(catalog.events.get("Comment Posted") ?? "")) {
        if (field.type === "VARCHAR[]") comment[field.key] = ["slopkit/rig"];
        else if (field.type === "BIGINT") comment[field.key] = 4;
        else if (field.type === "BOOLEAN") comment[field.key] = true;
        else comment[field.key] = "x";
      }
      await db.connection.run(
        `INSERT INTO events VALUES ('Comment Posted', 'track', '${JSON.stringify(comment)}'::JSON::VARIANT)`,
      );

      await applyCatalogViews(db.connection, catalog);

      const session = (
        await db.connection.runAndReadAll(
          `SELECT properties."rig.session.count" AS n FROM ${viewName("event", "session.completed")}`,
        )
      ).getRowObjectsJS() as Array<{ n: number | bigint }>;
      expect(Number(session[0]?.n)).toBe(3);

      const changed = (
        await db.connection.runAndReadAll(
          `SELECT properties."from" AS f, properties."to" AS t, properties.projects AS p
           FROM ${viewName("event", "Suggestion Status Changed")}`,
        )
      ).getRowObjectsJS() as Array<{ f: string; t: string; p: string[] }>;
      expect(changed[0]).toEqual({ f: "open", t: "shipped", p: ["slopkit/rig"] });

      const commentRows = (
        await db.connection.runAndReadAll(
          `SELECT properties.projects AS p FROM ${viewName("event", "Comment Posted")}`,
        )
      ).getRowObjectsJS() as Array<{ p: string[] }>;
      expect(commentRows[0]?.p).toEqual(["slopkit/rig"]);
    } finally {
      await db.close();
      await rm(dir, { recursive: true, force: true });
    }
  });
});

describe("POST /api/promote", () => {
  test("returns generic 400 without touching the panel db for rejected names and types", async () => {
    const dir = await mkdtemp(join(tmpdir(), "pa-promote-http-bad-"));
    let dbTouched = false;
    const state = {
      cfg: { repoRoot: dir } as PanelConfig,
      get db() {
        dbTouched = true;
        throw new Error("panel db touched");
      },
      panelCatalog: "p",
      entries: [],
    } as unknown as PanelState;
    const http = startPanelHttp(
      { httpHost: "127.0.0.1", httpPort: 0, internalToken: "" },
      Promise.resolve({ state, ui: { dist: "/tmp/missing-panel-dist" } }),
    );
    try {
      await new Promise((resolve) => setTimeout(resolve, 20));
      const cases = [
        { keys: { 'bad"quote': "VARCHAR" }, rejected: 'bad"quote' },
        { keys: { "bad name": "VARCHAR" }, rejected: "bad name" },
        { keys: { "a,b": "VARCHAR" }, rejected: "a,b" },
        { keys: { "a;b": "VARCHAR" }, rejected: "a;b" },
        { keys: { "a--b": "VARCHAR" }, rejected: "a--b" },
        { keys: { "a/*b": "VARCHAR" }, rejected: "a/*b" },
        { keys: { field: "VARCHAR(10)" }, rejected: "VARCHAR(10)" },
        { keys: { field: "STRUCT(a INT)" }, rejected: "STRUCT(a INT)" },
        { keys: { field: "VARCHAR[][]" }, rejected: "VARCHAR[][]" },
        { keys: { field: "varchar" }, rejected: "varchar" },
        { keys: { field: " VARCHAR " }, rejected: "VARCHAR" },
      ];
      for (const item of cases) {
        const res = await fetch(`${http.url}/api/promote`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ kind: "event", name: "Thing", keys: item.keys }),
        });
        expect(res.status).toBe(400);
        const body = await res.text();
        expect(body).toBe("invalid promote request");
        expect(body).not.toContain(item.rejected);
      }
      expect(dbTouched).toBe(false);
    } finally {
      http.stop();
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("rejects an invalid checked-in catalog before touching the panel db", async () => {
    const dir = await mkdtemp(join(tmpdir(), "pa-promote-http-catalog-"));
    await mkdir(join(dir, "catalog", "events"), { recursive: true });
    await writeFile(
      join(dir, "catalog", "events", "Bad.struct"),
      'STRUCT(\n  "bad name" VARCHAR\n)\n',
    );
    let dbTouched = false;
    const state = {
      cfg: { repoRoot: dir } as PanelConfig,
      get db() {
        dbTouched = true;
        throw new Error("panel db touched");
      },
      panelCatalog: "p",
      entries: [],
    } as unknown as PanelState;
    const http = startPanelHttp(
      { httpHost: "127.0.0.1", httpPort: 0, internalToken: "" },
      Promise.resolve({ state, ui: { dist: "/tmp/missing-panel-dist" } }),
    );
    try {
      await new Promise((resolve) => setTimeout(resolve, 20));
      const res = await fetch(`${http.url}/api/promote`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ kind: "event", name: "Thing", keys: { field: "VARCHAR" } }),
      });
      expect(res.status).toBe(400);
      expect(await res.text()).toBe("invalid promote request");
      expect(dbTouched).toBe(false);
    } finally {
      http.stop();
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("promotes accepted catalog-shaped fields and creates quoted views", async () => {
    const dir = await mkdtemp(join(tmpdir(), "pa-promote-http-ok-"));
    const repo = join(dir, "repo");
    await mkdir(join(repo, "catalog", "events"), { recursive: true });
    await mkdir(join(repo, "queries"), { recursive: true });
    await copyFile(
      join(fixtures, "Suggestion Status Changed.struct"),
      join(repo, "catalog", "events", "Suggestion Status Changed.struct"),
    );

    const col = await openCollectorDb(join(dir, "c.duckdb"));
    await col.connection.run(
      `INSERT INTO events (message_id, type, event, user_id, timestamp, received_at, properties, traits, context, instance)
       VALUES ('e1', 'track', 'Promoted Event', 'u', now(), now(), '{"rig.session.count":7}'::JSON::VARIANT, '{}'::JSON::VARIANT, '{}'::JSON::VARIANT, 'roast')`,
    );
    await ensureInstanceSchema(col.connection, "roast");
    const panel = await openPanelDb(join(dir, "p.duckdb"));
    const attach = {
      quackUri: "quack:localhost",
      token: "panel-token",
      filePath: join(dir, "c.duckdb"),
    };
    const panelCatalog = await bindInstanceCatalog(panel.connection, "roast", attach);
    const cfg = {
      instance: "roast",
      quackUri: attach.quackUri,
      quackToken: attach.token,
      collectorUrl: "http://127.0.0.1:7410",
      collectorDuckdbPath: attach.filePath,
      panelDuckdbPath: join(dir, "p.duckdb"),
      cacheDir: join(dir, "cache"),
      repoRoot: repo,
      repoUrl: "",
      repoBranch: "main",
      maxBytes: 33_554_432,
      maxRows: 500_000,
      httpHost: "127.0.0.1",
      httpPort: 0,
      internalToken: "",
    } satisfies PanelConfig;
    const state: PanelState = { cfg, db: panel, panelCatalog, entries: [] };
    const http = startPanelHttp(
      { httpHost: "127.0.0.1", httpPort: 0, internalToken: "" },
      Promise.resolve({ state, ui: { dist: "/tmp/missing-panel-dist" } }),
    );
    try {
      await new Promise((resolve) => setTimeout(resolve, 20));
      const res = await fetch(`${http.url}/api/promote`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          kind: "event",
          name: "Promoted Event",
          keys: {
            '"rig.session.count"': "BIGINT",
            from: "VARCHAR",
            projects: "VARCHAR[]",
            reply: "BOOLEAN",
          },
        }),
      });
      expect(res.status).toBe(200);
      const body = (await res.json()) as { path: string };
      expect(body.path).toBe(join("catalog", "events", "Promoted Event.struct"));

      const written = await readFile(join(repo, body.path), "utf8");
      expect(written).toContain('"rig.session.count" BIGINT');
      expect(written).toContain('"from" VARCHAR');
      expect(written).toContain('"projects" VARCHAR[]');
      expect(written).toContain('"reply" BOOLEAN');

      const rows = (
        await panel.connection.runAndReadAll(
          `SELECT properties."rig.session.count" AS n
           FROM ${viewName("event", "Promoted Event")}`,
        )
      ).getRowObjectsJS() as Array<{ n: number | bigint }>;
      expect(Number(rows[0]?.n)).toBe(7);
    } finally {
      http.stop();
      await panel.close();
      await col.close();
      await rm(dir, { recursive: true, force: true });
    }
  });
});
