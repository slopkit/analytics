# Instance Isolation Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Stamp `instance` on ingest, auto-create per-instance DuckDB views, bind each panel with `USE <instance>.collector`, and deny other schemas on the Quack proxy.

**Architecture:** One collector DuckDB. Write keys map to instance names. Domain tables gain `instance VARCHAR`. The collector creates `roast.events` (filtered) and `root.events` (unfiltered) views. The panel ATTACHes Quack as `_src`, builds `<instance>.collector.*` views, and emits `USE <instance>.collector`. Authored SQL is `FROM events`. The Quack HTTP proxy maps the token to an instance and runs `allowQuackSql` on UTF-8 SQL; binary Quack frames still require a matching token.

**Tech Stack:** Bun, TypeScript, `@duckdb/node-api`, Quack, Vite/MDX panel

**Spec:** `docs/superpowers/specs/2026-09-14-instance-isolation-design.md`

## Global Constraints

- Do not call the slice `namespace`. The column and glossary word is `instance`.
- Instance names match `^[A-Za-z_][A-Za-z0-9_]*$`. Reserved: `main`, `cache`, `information_schema`, `pg_catalog`. `root` is allowed and unfiltered.
- The collector ignores `instance` on the JSON body. The write key is the only source.
- The panel never issues collector DDL. The panel never rewrites authored SQL.
- Query files use `FROM events` / `FROM metrics`. They never contain `USE` or `collector.events`.
- This is a new project. Do not keep backwards compatibility.
- Tests: `bash scripts/with-libstdcxx bun test <file>`.
- Do not put `UNIQUE (message_id)` on domain tables.

## File structure

```
collector/src/instance.ts     name + parse maps + resolveInstance + allowQuackSql
collector/src/schemas.ts      ensureInstanceSchema()
collector/src/config.ts       maps on CollectorConfig
collector/src/schema.sql      instance column
collector/src/db.ts           migrateInstanceColumn()
collector/src/persist.ts      stamp instance
collector/src/http.ts         resolve + notify + schema
collector/src/notify.ts       notify instance + root
collector/src/quack.ts        token on proxy + allowQuackSql
collector/src/main.ts         ensure schemas at boot
panel/src/config.ts           PANEL_INSTANCE
panel/src/db.ts               bindInstanceCatalog() + USE
panel/src/cache.ts            CTAS on panel catalog cache
panel/src/catalog.ts          FROM events
panel/src/infer.ts            FROM events
template/queries/*.sql        FROM events / FROM metrics
samples/demo/queries/*.sql    same
deploy.nix                    root instance env
```

---

### Task 1: Instance config maps

**Files:**
- Create: `collector/src/instance.ts`
- Modify: `collector/src/config.ts`
- Test: `collector/tests/instance.test.ts`

**Interfaces:**
- Consumes: nothing
- Produces:
  - `export const INSTANCE_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/`
  - `export const RESERVED_INSTANCES = new Set(["main", "cache", "information_schema", "pg_catalog"])`
  - `export function assertInstanceName(name: string): string`
  - `export function parseInstanceMap(raw: string | undefined): Map<string, string>` — `instance:value,instance:value` → instance→value. Throws on bad name, reserved name, duplicate instance, or duplicate value.
  - `export function invertMap(forward: Map<string, string>): Map<string, string>` — value→instance
  - `export type CollectorConfig` gains `defaultInstance: string`, `writeKeys: Map<string, string>` (instance→key), `instanceByKey: Map<string, string>`, `quackTokens: Map<string, string>` (instance→token), `instanceByQuackToken: Map<string, string>`, `panelNotifyUrls: Map<string, string>` (instance→url). Remove lone `writeKey` and `quackToken` as the ingest/auth source; keep reading `COLLECTOR_WRITE_KEY` / `COLLECTOR_QUACK_TOKEN` as the single-entry fallback.

- [ ] **Step 1: Write the failing test**

```ts
import { describe, expect, test } from "bun:test";
import { loadConfig } from "../src/config";
import {
  assertInstanceName,
  invertMap,
  parseInstanceMap,
} from "../src/instance";

describe("assertInstanceName", () => {
  test("accepts roast and root", () => {
    expect(assertInstanceName("roast")).toBe("roast");
    expect(assertInstanceName("root")).toBe("root");
  });
  test("rejects reserved and illegal names", () => {
    expect(() => assertInstanceName("main")).toThrow();
    expect(() => assertInstanceName("cache")).toThrow();
    expect(() => assertInstanceName("roast-1")).toThrow();
  });
});

describe("parseInstanceMap", () => {
  test("parses instance:value pairs", () => {
    const m = parseInstanceMap("roast:sk_a,root:sk_b");
    expect(m.get("roast")).toBe("sk_a");
    expect(m.get("root")).toBe("sk_b");
  });
  test("throws on duplicate key or instance", () => {
    expect(() => parseInstanceMap("roast:a,hurl:a")).toThrow();
    expect(() => parseInstanceMap("roast:a,roast:b")).toThrow();
  });
});

describe("loadConfig instance maps", () => {
  test("WRITE_KEYS fills instanceByKey", () => {
    const cfg = loadConfig({
      COLLECTOR_WRITE_KEYS: "roast:sk_roast,root:sk_root",
    });
    expect(cfg.instanceByKey.get("sk_roast")).toBe("roast");
    expect(cfg.defaultInstance).toBe("local");
  });
  test("single WRITE_KEY maps to COLLECTOR_INSTANCE", () => {
    const cfg = loadConfig({
      COLLECTOR_WRITE_KEY: "only",
      COLLECTOR_INSTANCE: "laptop",
    });
    expect(cfg.instanceByKey.get("only")).toBe("laptop");
    expect(cfg.writeKeys.get("laptop")).toBe("only");
  });
  test("empty keys leave instanceByKey empty", () => {
    const cfg = loadConfig({});
    expect(cfg.instanceByKey.size).toBe(0);
    expect(cfg.defaultInstance).toBe("local");
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `bash scripts/with-libstdcxx bun test collector/tests/instance.test.ts`

Expected: FAIL (module or exports missing)

- [ ] **Step 3: Write minimal implementation**

`collector/src/instance.ts`:

```ts
export const INSTANCE_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;
export const RESERVED_INSTANCES = new Set([
  "main",
  "cache",
  "information_schema",
  "pg_catalog",
]);

export function assertInstanceName(name: string): string {
  if (!INSTANCE_NAME.test(name) || RESERVED_INSTANCES.has(name)) {
    throw new Error(`invalid instance ${name}`);
  }
  return name;
}

export function parseInstanceMap(raw: string | undefined): Map<string, string> {
  const out = new Map<string, string>();
  if (!raw?.trim()) return out;
  const seenValues = new Set<string>();
  for (const part of raw.split(",")) {
    const idx = part.indexOf(":");
    if (idx <= 0) throw new Error(`invalid instance map entry ${part}`);
    const instance = assertInstanceName(part.slice(0, idx).trim());
    const value = part.slice(idx + 1);
    if (!value) throw new Error(`empty value for ${instance}`);
    if (out.has(instance) || seenValues.has(value)) {
      throw new Error(`duplicate instance map entry`);
    }
    out.set(instance, value);
    seenValues.add(value);
  }
  return out;
}

export function invertMap(forward: Map<string, string>): Map<string, string> {
  const out = new Map<string, string>();
  for (const [k, v] of forward) out.set(v, k);
  return out;
}
```

In `loadConfig`:

```ts
const defaultInstance = assertInstanceName(env.COLLECTOR_INSTANCE ?? "local");
let writeKeys = parseInstanceMap(env.COLLECTOR_WRITE_KEYS);
if (writeKeys.size === 0 && env.COLLECTOR_WRITE_KEY) {
  writeKeys = new Map([[defaultInstance, env.COLLECTOR_WRITE_KEY]]);
}
const quackTokens = parseInstanceMap(env.COLLECTOR_QUACK_TOKENS);
if (quackTokens.size === 0) {
  quackTokens.set(defaultInstance, env.COLLECTOR_QUACK_TOKEN ?? "panel-token");
}
const panelNotifyUrls = parseInstanceMap(env.COLLECTOR_PANEL_NOTIFY_URLS);
if (panelNotifyUrls.size === 0 && env.COLLECTOR_PANEL_NOTIFY_URL) {
  panelNotifyUrls.set(defaultInstance, env.COLLECTOR_PANEL_NOTIFY_URL);
}
```

Drop `writeKey` and `quackToken` from the type. Use `instanceByKey = invertMap(writeKeys)` and `instanceByQuackToken = invertMap(quackTokens)`.

- [ ] **Step 4: Run test to verify it passes**

Run: `bash scripts/with-libstdcxx bun test collector/tests/instance.test.ts`

Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add collector/src/instance.ts collector/src/config.ts collector/tests/instance.test.ts
git commit -m "Add instance name checks and write-key maps."
```

---

### Task 2: Stamp instance on ingest

**Files:**
- Modify: `collector/src/schema.sql`, `collector/src/db.ts`, `collector/src/persist.ts`, `collector/src/http.ts`, `collector/src/validate.ts`
- Test: `collector/tests/events_http.test.ts`, `collector/tests/instance_http.test.ts`

**Interfaces:**
- Consumes: `instanceByKey`, `defaultInstance` from Task 1
- Produces:
  - `export function resolveInstance(authorization: string | null, instanceByKey: Map<string, string>, defaultInstance: string): { ok: true; instance: string } | { ok: false }`
  - persist functions take `instance: string` on each row (add `instance` to `EventRow` / `MetricRow` / span / log at the HTTP layer, not from the body)
  - `migrateInstanceColumn(connection)` adds `instance VARCHAR` and backfills `'local'`

- [ ] **Step 1: Write the failing test**

`collector/tests/instance_http.test.ts`:

```ts
import { describe, expect, test } from "bun:test";
import { startCollector } from "./helpers";

function basic(key: string) {
  return `Basic ${Buffer.from(`${key}:`).toString("base64")}`;
}

describe("instance stamp", () => {
  test("write key roast stamps instance roast and ignores body.instance", async () => {
    await startCollector(
      { COLLECTOR_WRITE_KEYS: "roast:sk_roast,root:sk_root" },
      async ({ url, db }) => {
        const res = await fetch(`${url}/v1/track`, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            authorization: basic("sk_roast"),
          },
          body: JSON.stringify({
            type: "track",
            event: "Signed Up",
            userId: "u1",
            instance: "root",
          }),
        });
        expect(res.status).toBe(200);
        const q = await db.connection.runAndReadAll(
          `SELECT instance, event FROM events`,
        );
        expect(q.getRowObjectsJS()[0]).toMatchObject({
          instance: "roast",
          event: "Signed Up",
        });
      },
    );
  });

  test("unknown key is 401 when the map is set", async () => {
    await startCollector(
      { COLLECTOR_WRITE_KEYS: "roast:sk_roast" },
      async ({ url }) => {
        const res = await fetch(`${url}/v1/track`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            type: "track",
            event: "X",
            userId: "u1",
          }),
        });
        expect(res.status).toBe(401);
      },
    );
  });

  test("empty map stamps COLLECTOR_INSTANCE without a key", async () => {
    await startCollector({ COLLECTOR_INSTANCE: "laptop" }, async ({ url, db }) => {
      const res = await fetch(`${url}/v1/track`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          type: "track",
          event: "X",
          userId: "u1",
        }),
      });
      expect(res.status).toBe(200);
      const q = await db.connection.runAndReadAll(`SELECT instance FROM events`);
      expect(q.getRowObjectsJS()[0]).toMatchObject({ instance: "laptop" });
    });
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `bash scripts/with-libstdcxx bun test collector/tests/instance_http.test.ts`

Expected: FAIL (no `instance` column and/or 401 missing)

- [ ] **Step 3: Write minimal implementation**

Add `instance VARCHAR` to all four domain tables in `schema.sql`.

`db.ts` after `applySchema`:

```ts
export async function migrateInstanceColumn(connection: DuckDBConnection) {
  for (const table of ["events", "metrics", "otel_spans", "otel_logs"]) {
    try {
      await connection.run(`ALTER TABLE ${table} ADD COLUMN instance VARCHAR`);
    } catch {
      /* already present */
    }
    await connection.run(
      `UPDATE ${table} SET instance = 'local' WHERE instance IS NULL`,
    );
  }
}
```

Call it from `openCollectorDb`.

`resolveInstance` in `instance.ts`: if `instanceByKey.size === 0` return `{ ok: true, instance: defaultInstance }`. Else parse Basic auth the same way `validateWriteKey` does today; lookup the key; missing → `{ ok: false }`.

HTTP: replace `validateWriteKey` with `resolveInstance`. Pass `instance` into persist. Add `instance` to INSERT column lists. Ignore `body.instance`.

Fix `startCollector` helpers and any compile errors from removed `cfg.writeKey`.

- [ ] **Step 4: Run tests**

Run: `bash scripts/with-libstdcxx bun test collector/tests/instance_http.test.ts collector/tests/events_http.test.ts`

Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add collector/src/schema.sql collector/src/db.ts collector/src/persist.ts collector/src/http.ts collector/src/validate.ts collector/src/instance.ts collector/tests/instance_http.test.ts
git commit -m "Stamp instance from the write key on ingest."
```

---

### Task 3: Auto-create instance schemas

**Files:**
- Create: `collector/src/schemas.ts`
- Modify: `collector/src/main.ts`, `collector/src/http.ts`
- Test: `collector/tests/schemas.test.ts`

**Interfaces:**
- Consumes: `assertInstanceName`
- Produces: `export async function ensureInstanceSchema(connection: DuckDBConnection, instance: string): Promise<void>`

- [ ] **Step 1: Write the failing test**

```ts
import { expect, test } from "bun:test";
import { withTempDb } from "./helpers";
import { ensureInstanceSchema } from "../src/schemas";

test("roast views filter; root views do not", async () => {
  await withTempDb(async (db) => {
    await db.connection.run(
      `INSERT INTO events (message_id, type, event, user_id, timestamp, received_at, properties, traits, context, instance)
       VALUES
         ('a', 'track', 'A', 'u', now(), now(), '{}'::JSON::VARIANT, '{}'::JSON::VARIANT, '{}'::JSON::VARIANT, 'roast'),
         ('b', 'track', 'B', 'u', now(), now(), '{}'::JSON::VARIANT, '{}'::JSON::VARIANT, '{}'::JSON::VARIANT, 'hurl')`,
    );
    await ensureInstanceSchema(db.connection, "roast");
    await ensureInstanceSchema(db.connection, "root");
    const roast = await db.connection.runAndReadAll(
      `SELECT event FROM roast.events ORDER BY event`,
    );
    expect(roast.getRowObjectsJS().map((r) => r.event)).toEqual(["A"]);
    const root = await db.connection.runAndReadAll(
      `SELECT event FROM root.events ORDER BY event`,
    );
    expect(root.getRowObjectsJS().map((r) => r.event)).toEqual(["A", "B"]);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `bash scripts/with-libstdcxx bun test collector/tests/schemas.test.ts`

Expected: FAIL

- [ ] **Step 3: Write minimal implementation**

```ts
const TABLES = ["events", "metrics", "otel_spans", "otel_logs"] as const;

export async function ensureInstanceSchema(
  connection: DuckDBConnection,
  instance: string,
) {
  assertInstanceName(instance);
  const ident = instance; // already safe
  await connection.run(`CREATE SCHEMA IF NOT EXISTS ${ident}`);
  for (const table of TABLES) {
    if (instance === "root") {
      await connection.run(
        `CREATE OR REPLACE VIEW ${ident}.${table} AS SELECT * FROM main.${table}`,
      );
    } else {
      await connection.run(
        `CREATE OR REPLACE VIEW ${ident}.${table} AS SELECT * FROM main.${table} WHERE instance = '${ident}'`,
      );
    }
  }
}
```

`main.ts`: after open, `for (const name of cfg.writeKeys.keys()) await ensureInstanceSchema(...)`; if `writeKeys` is empty, `ensureInstanceSchema(db.connection, cfg.defaultInstance)`.

HTTP: after a successful insert, `await ensureInstanceSchema(db.connection, instance)`.

- [ ] **Step 4: Run test to verify it passes**

Run: `bash scripts/with-libstdcxx bun test collector/tests/schemas.test.ts`

Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add collector/src/schemas.ts collector/src/main.ts collector/src/http.ts collector/tests/schemas.test.ts
git commit -m "Create instance schemas and views on boot and first write."
```

---

### Task 4: Notify instance and root

**Files:**
- Modify: `collector/src/notify.ts`, `collector/src/http.ts`
- Test: `collector/tests/notify.test.ts`

**Interfaces:**
- Consumes: `panelNotifyUrls: Map<string, string>`
- Produces: `export async function notifyInstancePanels(urls: Map<string, string>, instance: string, fetchImpl?: typeof fetch): Promise<void>`

- [ ] **Step 1: Write the failing test**

```ts
import { expect, test } from "bun:test";
import { notifyInstancePanels } from "../src/notify";

test("notifies the writer instance and root only", async () => {
  const hits: string[] = [];
  const fetchImpl = (async (url: string | URL) => {
    hits.push(String(url));
    return new Response(null, { status: 204 });
  }) as unknown as typeof fetch;
  await notifyInstancePanels(
    new Map([
      ["roast", "http://roast/internal/notify"],
      ["hurl", "http://hurl/internal/notify"],
      ["root", "http://root/internal/notify"],
    ]),
    "roast",
    fetchImpl,
  );
  expect(hits.sort()).toEqual([
    "http://roast/internal/notify",
    "http://root/internal/notify",
  ]);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `bash scripts/with-libstdcxx bun test collector/tests/notify.test.ts`

Expected: FAIL

- [ ] **Step 3: Write minimal implementation**

```ts
export async function notifyInstancePanels(
  urls: Map<string, string>,
  instance: string,
  fetchImpl: typeof fetch = fetch,
) {
  const targets = new Set<string>();
  const a = urls.get(instance);
  const b = urls.get("root");
  if (a) targets.add(a);
  if (b) targets.add(b);
  for (const url of targets) {
    await fetchImpl(url, { method: "POST" });
  }
}
```

HTTP: after insert, `notifyInstancePanels(cfg.panelNotifyUrls, instance, fetchImpl)` instead of `notifyPanel(cfg.panelNotifyUrl)`. Keep `notifyPanel` if something else still calls it, or delete it.

- [ ] **Step 4: Run test to verify it passes**

Run: `bash scripts/with-libstdcxx bun test collector/tests/notify.test.ts`

Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add collector/src/notify.ts collector/src/http.ts collector/tests/notify.test.ts
git commit -m "Notify the instance panel and root after ingest."
```

---

### Task 5: Quack proxy instance wall

**Files:**
- Modify: `collector/src/instance.ts`, `collector/src/quack.ts`, `collector/src/http.ts`
- Test: `collector/tests/quack_acl.test.ts`

**Interfaces:**
- Consumes: `instanceByQuackToken`, `allowQuackSql`
- Produces:
  - `export function allowQuackSql(sql: string, instance: string, knownInstances: string[]): boolean`
  - `export function tokenFromQuackRequest(req: Request): string | null` — `Authorization` Basic/Bearer, query `token`, header `x-quack-token`
  - `proxyQuack(req, quackUri, opts?: { instance: string; knownInstances: string[] })` — if the body is valid UTF-8 text, require `allowQuackSql`; if not text, forward only when a token mapped to an instance. Missing/unknown token when `instanceByQuackToken.size > 0` and proxy is on → 401. Denied SQL → 403.

- [ ] **Step 1: Write the failing test**

```ts
import { describe, expect, test } from "bun:test";
import { allowQuackSql } from "../src/instance";

const known = ["roast", "hurl", "root"];

describe("allowQuackSql", () => {
  test("roast may select roast.events and unqualified events", () => {
    expect(allowQuackSql("SELECT * FROM events", "roast", known)).toBe(true);
    expect(allowQuackSql("SELECT * FROM roast.events", "roast", known)).toBe(true);
  });
  test("roast may not read main, root, or hurl", () => {
    expect(allowQuackSql("SELECT * FROM main.events", "roast", known)).toBe(false);
    expect(allowQuackSql("SELECT * FROM root.events", "roast", known)).toBe(false);
    expect(allowQuackSql("SELECT * FROM hurl.events", "roast", known)).toBe(false);
    expect(allowQuackSql("SELECT * FROM /* main.events */ events", "roast", known)).toBe(true);
    expect(allowQuackSql("SELECT * FROM main.events -- x", "roast", known)).toBe(false);
  });
  test("root may read main and every instance", () => {
    expect(allowQuackSql("SELECT * FROM main.events", "root", known)).toBe(true);
    expect(allowQuackSql("SELECT * FROM hurl.events", "root", known)).toBe(true);
  });
  test("rejects DML even when it starts with WITH", () => {
    expect(
      allowQuackSql("WITH x AS (SELECT 1) INSERT INTO events SELECT * FROM x", "roast", known),
    ).toBe(false);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `bash scripts/with-libstdcxx bun test collector/tests/quack_acl.test.ts`

Expected: FAIL

- [ ] **Step 3: Write minimal implementation**

`allowQuackSql`:
1. Strip `--` line comments and `/* */` blocks.
2. If the remaining text matches `\b(INSERT|UPDATE|DELETE|MERGE|COPY|CREATE|DROP|ALTER|CALL|ATTACH|DETACH|PRAGMA|INSTALL|LOAD)\b` (case-insensitive) → false.
3. Find `identifier.identifier` tokens with `\b([A-Za-z_][A-Za-z0-9_]*)\s*\.\s*([A-Za-z_][A-Za-z0-9_]*)\b`.
4. If the left name is `main` or any `knownInstances` entry other than `instance` (and instance is not `root`) → false.
5. `root` skips step 4.
6. Otherwise true.

`proxyQuack`: read `arrayBuffer`, decode UTF-8; if it looks like SQL (trim starts with a letter or `(`), run `allowQuackSql`. Forward the same bytes to localhost Quack. HTTP `fetch` in `startCollectorHttp` must pass instance + known list when `quackProxy` is on.

Add one HTTP case in `collector/tests/quack.test.ts`: proxy on, token `tok_roast` mapped to roast, POST body `SELECT * FROM main.events` → 403.

- [ ] **Step 4: Run tests**

Run: `bash scripts/with-libstdcxx bun test collector/tests/quack_acl.test.ts collector/tests/quack.test.ts`

Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add collector/src/instance.ts collector/src/quack.ts collector/src/http.ts collector/tests/quack_acl.test.ts collector/tests/quack.test.ts
git commit -m "Deny foreign instance schemas on the Quack proxy."
```

---

### Task 6: Panel USE bind

**Files:**
- Modify: `panel/src/config.ts`, `panel/src/db.ts`, `panel/src/main.ts`, `panel/src/cache.ts`
- Test: `panel/tests/bind_instance.test.ts`

**Interfaces:**
- Consumes: collector views from Task 3
- Produces:
  - `PanelConfig.instance: string` — `PANEL_INSTANCE` or `basename(repoRoot)` after `assertInstanceName`
  - `export async function bindInstanceCatalog(connection, instance, opts: { quackUri; token; filePath?: string }): Promise<string>` — ATTACH Quack as `_src` (reuse `attachCollector` but alias `_src`), `ATTACH ':memory:' AS ${instance}`, create `instance.collector` views onto `_src.instance.table`, `USE ${instance}.collector`. Returns the panel file catalog name from `SELECT current_database()` **before** `USE` (needed for cache CTAS).
  - `materialize` takes `panelCatalog: string` and runs `CREATE OR REPLACE TABLE ${panelCatalog}.cache.${name} AS ${sql}`

- [ ] **Step 1: Write the failing test**

```ts
import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openCollectorDb } from "../../collector/src/db";
import { ensureInstanceSchema } from "../../collector/src/schemas";
import { bindInstanceCatalog, openPanelDb } from "../src/db";

test("USE instance.collector makes FROM events the roast slice", async () => {
  const dir = await mkdtemp(join(tmpdir(), "pa-bind-"));
  const col = await openCollectorDb(join(dir, "c.duckdb"));
  await col.connection.run(
    `INSERT INTO events (message_id, type, event, user_id, timestamp, received_at, properties, traits, context, instance)
     VALUES
       ('a', 'track', 'A', 'u', now(), now(), '{}'::JSON::VARIANT, '{}'::JSON::VARIANT, '{}'::JSON::VARIANT, 'roast'),
       ('b', 'track', 'B', 'u', now(), now(), '{}'::JSON::VARIANT, '{}'::JSON::VARIANT, '{}'::JSON::VARIANT, 'hurl')`,
  );
  await ensureInstanceSchema(col.connection, "roast");
  const panel = await openPanelDb(join(dir, "p.duckdb"));
  await bindInstanceCatalog(panel.connection, "roast", {
    quackUri: "quack:localhost",
    token: "panel-token",
    filePath: join(dir, "c.duckdb"),
  });
  const q = await panel.connection.runAndReadAll(`SELECT event FROM events ORDER BY event`);
  expect(q.getRowObjectsJS().map((r) => r.event)).toEqual(["A"]);
  await panel.close();
  await col.close();
  await rm(dir, { recursive: true, force: true });
});
```

File ATTACH fallback is enough; do not require Quack in this test.

- [ ] **Step 2: Run test to verify it fails**

Run: `bash scripts/with-libstdcxx bun test panel/tests/bind_instance.test.ts`

Expected: FAIL

- [ ] **Step 3: Write minimal implementation**

Change `attachCollector` to take `alias = "_src"`.

`bindInstanceCatalog`:

```ts
export async function bindInstanceCatalog(
  connection: DuckDBConnection,
  instance: string,
  opts: { quackUri: string; token: string; filePath?: string },
): Promise<string> {
  const catalog = (
    await connection.runAndReadAll("SELECT current_database() AS d")
  ).getRowObjectsJS()[0] as { d: string };
  await attachCollector(connection, opts, "_src");
  await connection.run(`ATTACH ':memory:' AS ${instance}`);
  await connection.run(`CREATE SCHEMA ${instance}.collector`);
  for (const table of ["events", "metrics", "otel_spans", "otel_logs"]) {
    await connection.run(
      `CREATE VIEW ${instance}.collector.${table} AS SELECT * FROM _src.${instance}.${table}`,
    );
  }
  await connection.run(`USE ${instance}.collector`);
  return catalog.d;
}
```

`loadPanelConfig`: `instance: assertInstanceName(env.PANEL_INSTANCE ?? basename(repoRoot))`. Import `assertInstanceName` from collector or a tiny shared copy in `panel/src/instance.ts` (prefer `panel/src/instance.ts` that re-exports or duplicates the regex — do not create a new workspace package).

`main.ts`: call `bindInstanceCatalog` instead of `attachCollector`. Store `panelCatalog` on `PanelState` if cache needs it.

`materialize`: `CREATE OR REPLACE TABLE "${panelCatalog}".cache.${name} AS ${sql}` and the same qualifier on `count(*)` and `COPY`.

- [ ] **Step 4: Run test to verify it passes**

Run: `bash scripts/with-libstdcxx bun test panel/tests/bind_instance.test.ts`

Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add panel/src/config.ts panel/src/db.ts panel/src/main.ts panel/src/cache.ts panel/src/http.ts panel/tests/bind_instance.test.ts
git commit -m "Bind the panel with USE instance.collector."
```

---

### Task 7: Authored SQL is FROM events

**Files:**
- Modify: `panel/src/infer.ts`, `panel/src/catalog.ts`, `panel/tests/infer.test.ts`, `template/queries/*.sql`, `samples/demo/queries/*.sql`
- Test: `panel/tests/infer.test.ts`, `panel/tests/catalog_name.test.ts`

**Interfaces:**
- Consumes: `USE <instance>.collector` from Task 6
- Produces: every panel SQL string uses `FROM events` / `FROM metrics`

- [ ] **Step 1: Write the failing test**

In `panel/tests/infer.test.ts`, change the fixture from `CREATE SCHEMA collector; CREATE TABLE collector.events` to:

```sql
CREATE TABLE events (
  event VARCHAR,
  timestamp TIMESTAMP,
  properties VARIANT
);
CREATE TABLE metrics (
  name VARCHAR,
  time TIMESTAMP,
  attributes VARIANT
);
```

Insert into `events` / `metrics`. Keep the same infer assertions.

Add `panel/tests/sql_names.test.ts`:

```ts
import { expect, test } from "bun:test";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

test("authored SQL does not use collector.events", () => {
  const roots = ["template/queries", "samples/demo/queries"];
  for (const root of roots) {
    for (const file of readdirSync(root)) {
      if (!file.endsWith(".sql")) continue;
      const sql = readFileSync(join(root, file), "utf8");
      expect(sql, file).not.toMatch(/collector\.(events|metrics)/);
      expect(sql, file).not.toMatch(/\bUSE\b/i);
    }
  }
  const infer = readFileSync("panel/src/infer.ts", "utf8");
  const catalog = readFileSync("panel/src/catalog.ts", "utf8");
  expect(infer).not.toMatch(/collector\.events/);
  expect(catalog).not.toMatch(/collector\.events/);
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `bash scripts/with-libstdcxx bun test panel/tests/sql_names.test.ts panel/tests/infer.test.ts`

Expected: FAIL on `collector.events`

- [ ] **Step 3: Replace names**

In `infer.ts` and `catalog.ts`, `FROM collector.events` → `FROM events`, `FROM collector.metrics` → `FROM metrics`.

In every `template/queries/*.sql` and `samples/demo/queries/*.sql`, same replacement.

- [ ] **Step 4: Run tests**

Run: `bash scripts/with-libstdcxx bun test panel/`

Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add panel/src/infer.ts panel/src/catalog.ts panel/tests template/queries samples/demo/queries
git commit -m "Query events and metrics without a collector catalog prefix."
```

---

### Task 8: Deploy root instance

**Files:**
- Modify: `deploy.nix`

**Interfaces:**
- Consumes: env maps from Task 1
- Produces: production collector/panel env for the `root` instance of this app

- [ ] **Step 1: Update deploy.nix**

No automated cluster test. After editing, `nix-instantiate --parse deploy.nix` must succeed.

Set shared `app.env`:

```nix
COLLECTOR_WRITE_KEYS = "root:sk_root";
COLLECTOR_QUACK_TOKENS = "root:tok_root";
COLLECTOR_INSTANCE = "root";
```

Collector component env: keep host/port/path/proxy; add

```nix
COLLECTOR_PANEL_NOTIFY_URLS = "root:http://panel/internal/notify";
```

Remove `COLLECTOR_PANEL_NOTIFY_URL` and the old shared `COLLECTOR_QUACK_TOKEN` / `PANEL_QUACK_TOKEN` pair.

Panel component env: add

```nix
PANEL_INSTANCE = "root";
PANEL_QUACK_TOKEN = "tok_root";
```

Do not add a second product panel in this repo. Adding roast later is a write key, a token, a notify URL, a component, and a panel repo.

- [ ] **Step 2: Parse deploy.nix**

Run: `nix-instantiate --parse deploy.nix`

Expected: exit 0

- [ ] **Step 3: Run the full unit suite**

Run: `bash scripts/with-libstdcxx bun test`

Expected: all tests PASS

- [ ] **Step 4: Commit**

```bash
git add deploy.nix
git commit -m "Deploy the shared collector with a root panel instance."
```

---

## Self-review

| Spec requirement | Task |
|---|---|
| Write key map + stamp, ignore body `instance` | 1, 2 |
| Empty map + `COLLECTOR_INSTANCE` | 1, 2 |
| `instance` column + backfill | 2 |
| Auto schemas, root unfiltered | 3 |
| Notify instance + root | 4 |
| Proxy deny main/foreign; root may read all | 5 |
| `USE <instance>.collector` emitted by panel | 6 |
| Authored `FROM events`, no `USE` in files | 7 |
| Deploy one collector, root panel | 8 |
| Relay re-stamp | already true: global ingest uses Task 2 |

No TBD. `allowQuackSql` is the inspectable-SQL wall; binary Quack frames are token-gated only (Quack’s wire type is `application/duckdb`).
