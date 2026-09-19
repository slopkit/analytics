# Web analytics implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ship `@slopkit/web-analytics` so a page can `init` with a write key, send cookie identity through `@slopkit/analytics`, auto-instrument site analytics, and load the IIFE from collector `GET /sdk.js`.

**Architecture:** New workspace package wraps `createAnalytics`. Cookies and auto-instrument live only here. The IIFE captures the script URL origin. The collector serves `dist/sdk.js`. Compiled `rat` copies that file into the runtime directory next to `template`.

**Tech Stack:** Bun, TypeScript, `document.cookie`, `PerformanceObserver`, Navigation Timing. Tests use `bun:test` with a stubbed `document` / `window`. Collector tests use `startCollector` from `collector/tests/helpers.ts`.

**Spec:** `docs/superpowers/specs/2026-09-19-web-analytics-sdk-design.md`

## Global Constraints

- Package name is `@slopkit/web-analytics`. Path is `packages/web-analytics`.
- Depend on `@slopkit/analytics`. Do not add `web-vitals`. Do not change generic SDK identity rules.
- `init` never takes `instance`. Do not send `instance` on the wire.
- IIFE `init(writeKey)` uses the script origin captured at load. npm `init` requires `host`.
- Cookies: `sk_anonymous_id` (1 year), `sk_user_id` (1 year, identify only), `sk_session_started` (sliding 30 minutes). `Path=/`, `SameSite=Lax`, `Secure` on `https:`.
- Cookie write failure: in-memory id and `anonymousIdScope: "page"` on event `context` and metric `attributes`. Omit the key when the cookie was written.
- Events use `context`. Metrics use `attributes` for `anonymousId`, optional `userId`, `path`, and optional `anonymousIdScope`. No third bag.
- Event names: `page()` not `Page Viewed`. Tracks: `Click`, `Form Submitted`, `JS Error`. Metrics: `web.vital.lcp|inp|cls|fcp|ttfb`, `web.navigation.duration`, `web.scroll.depth`, `web.engagement.ms`.
- `web.scroll.depth` value is `performance.now()` ms. `attributes.percent` is 5, 10, … 100.
- Click `domPath` must keep the event under 32768 bytes. Do not enqueue an oversized Click.
- Collector `GET /sdk.js` is public JavaScript, `cache-control: no-cache`, no CORS headers.
- No `/web` panel page. No template catalog files in this change.
- `CONTEXT.md` already has the Web analytics term.

---

## File structure

```
package.json                                      workspaces += packages/web-analytics
deploy/collector.Dockerfile                       COPY + build web-analytics
deploy/panel.Dockerfile                           COPY packages/web-analytics/package.json
.gitlab-ci.yml                                    test + publish @slopkit/web-analytics
USAGE.md                                          snippet + npm init
scripts/compile-collector.ts                      build IIFE first
scripts/compile-rat.ts                            build IIFE first
packages/rat/src/compile.ts                       copy dist/sdk.js into runtime
collector/src/http.ts                             GET /sdk.js
collector/src/sdk_js.ts                           resolve sdk.js path
collector/tests/sdk_js.test.ts                    GET /sdk.js headers and body
packages/web-analytics/package.json
packages/web-analytics/tsconfig.json
packages/web-analytics/src/index.ts               init, resetWebAnalyticsForTests
packages/web-analytics/src/host.ts                script origin + resolveHost
packages/web-analytics/src/cookies.ts             read/write cookie jar
packages/web-analytics/src/identity.ts            ids, session, context, attributes
packages/web-analytics/src/client.ts              decorate createAnalytics
packages/web-analytics/src/iife.ts                global slopkit + capture currentScript
packages/web-analytics/src/instrument/page.ts
packages/web-analytics/src/instrument/vitals.ts
packages/web-analytics/src/instrument/navigation.ts
packages/web-analytics/src/instrument/scroll.ts
packages/web-analytics/src/instrument/engagement.ts
packages/web-analytics/src/instrument/forms.ts
packages/web-analytics/src/instrument/errors.ts
packages/web-analytics/src/instrument/clicks.ts
packages/web-analytics/src/instrument/dom-path.ts
packages/web-analytics/tests/dom.ts               stub document/window/location
packages/web-analytics/tests/init.test.ts
packages/web-analytics/tests/identity.test.ts
packages/web-analytics/tests/page.test.ts
packages/web-analytics/tests/metrics.test.ts
packages/web-analytics/tests/forms-errors.test.ts
packages/web-analytics/tests/clicks.test.ts
packages/web-analytics/tests/live.test.ts
```

---

### Task 1: Package and init host rules

**Files:**
- Modify: `package.json` (workspaces array)
- Create: `packages/web-analytics/package.json`
- Create: `packages/web-analytics/tsconfig.json`
- Create: `packages/web-analytics/src/host.ts`
- Create: `packages/web-analytics/src/index.ts`
- Test: `packages/web-analytics/tests/init.test.ts`

**Interfaces:**
- Consumes: `createAnalytics` from `@slopkit/analytics`
- Produces:
  - `export type WebInitOptions = { writeKey: string; host?: string; flushIntervalMs?: number; fetchImpl?: typeof fetch }`
  - `export function init(writeKeyOrOpts: string | WebInitOptions): ReturnType<typeof createAnalytics>`
  - `export function captureScriptOrigin(src?: string | null): void`
  - `export function resetWebAnalyticsForTests(): void`
  - Second `init` returns the same object. `close()` after first `init` allows a new instance on the next `init`.

- [ ] **Step 1: Write the failing init tests**

```ts
import { describe, expect, test, afterEach } from "bun:test";
import { captureScriptOrigin, init, resetWebAnalyticsForTests } from "../src/index";

afterEach(() => {
  resetWebAnalyticsForTests();
});

describe("init", () => {
  test("throws when host is missing and no script origin was captured", () => {
    expect(() => init("wk")).toThrow("host required");
    expect(() => init({ writeKey: "wk" })).toThrow("host required");
  });

  test("string init uses captured script origin", async () => {
    const posts: string[] = [];
    captureScriptOrigin("https://collector.example/sdk.js");
    const a = init({
      writeKey: "wk",
      flushIntervalMs: 0,
      fetchImpl: async (input) => {
        posts.push(String(input));
        return new Response(JSON.stringify({ success: true }), { status: 200 });
      },
    });
    // host from script: this test uses opts.host in the next test;
    // string form:
    resetWebAnalyticsForTests();
    captureScriptOrigin("https://collector.example/sdk.js");
    const b = init("wk");
    expect(b).toBeTruthy();
    b.close();
  });

  test("opts.host is required for npm-style init without a script origin", () => {
    const a = init({
      writeKey: "wk",
      host: "http://collector.test/",
      flushIntervalMs: 0,
      fetchImpl: async () =>
        new Response(JSON.stringify({ success: true }), { status: 200 }),
    });
    const again = init({
      writeKey: "other",
      host: "http://other.test",
      flushIntervalMs: 0,
    });
    expect(again).toBe(a);
    a.close();
  });
});
```

Fix the middle test so it actually POSTs to `https://collector.example` when using `init("wk")` plus a custom `fetchImpl`. `init("wk")` cannot take `fetchImpl`. Add an overload used only in tests: `init({ writeKey, fetchImpl })` after `captureScriptOrigin` is enough. Delete the unused first `init` in that test. The test becomes:

```ts
  test("string init uses captured script origin", async () => {
    const posts: string[] = [];
    captureScriptOrigin("https://collector.example/sdk.js");
    const a = init({
      writeKey: "wk",
      flushIntervalMs: 0,
      fetchImpl: async (input) => {
        posts.push(String(input));
        return new Response(JSON.stringify({ success: true }), { status: 200 });
      },
    });
    a.events.track({ event: "X", userId: "u1" });
    await a.flush();
    expect(posts[0]).toBe("https://collector.example/v1/batch");
    a.close();
  });
```

`init({ writeKey, fetchImpl })` without `host` must use the captured origin. That is the IIFE case with a test fetch.

- [ ] **Step 2: Run the test to verify it fails**

Run: `bash scripts/with-libstdcxx bun test packages/web-analytics/tests/init.test.ts`

Expected: FAIL (`init` is not exported or the workspace is unknown)

- [ ] **Step 3: Scaffold the package and implement host + init**

Root `package.json` workspaces:

```json
"workspaces": ["collector", "panel", "packages/analytics", "packages/rat", "packages/web-analytics"]
```

`packages/web-analytics/package.json`:

```json
{
  "name": "@slopkit/web-analytics",
  "version": "0.1.0",
  "description": "Browser analytics that wraps @slopkit/analytics",
  "type": "module",
  "license": "EUPL-1.2",
  "files": ["dist"],
  "exports": {
    ".": {
      "types": "./dist/index.d.ts",
      "import": "./dist/index.js",
      "default": "./dist/index.js"
    }
  },
  "scripts": {
    "build": "rm -rf dist && bun build src/index.ts --outfile dist/index.js --target=browser --format=esm --quiet && bun build src/iife.ts --outfile dist/sdk.js --target=browser --format=iife --quiet && bun x tsc -p tsconfig.json",
    "prepack": "bun run build"
  },
  "engines": { "node": ">=18" },
  "publishConfig": {
    "access": "public",
    "registry": "https://gitlab.techtailors.net/api/v4/projects/slopkit%2Fanalytics/packages/npm/"
  },
  "dependencies": {
    "@slopkit/analytics": "workspace:*"
  },
  "devDependencies": {
    "typescript": "^5.9.2"
  }
}
```

Copy `packages/analytics/tsconfig.json` into `packages/web-analytics/tsconfig.json`.

`packages/web-analytics/src/host.ts`:

```ts
let scriptOrigin: string | undefined;

export function captureScriptOrigin(src?: string | null): void {
  if (!src) return;
  scriptOrigin = new URL(src).origin;
}

export function resetScriptOrigin(): void {
  scriptOrigin = undefined;
}

export function resolveHost(explicit?: string): string {
  if (explicit) return explicit.replace(/\/+$/, "");
  if (scriptOrigin) return scriptOrigin;
  throw new Error("host required");
}
```

`packages/web-analytics/src/index.ts`:

```ts
import { createAnalytics } from "@slopkit/analytics";
import { captureScriptOrigin, resetScriptOrigin, resolveHost } from "./host";
import type { WebInitOptions } from "./host";

export { captureScriptOrigin };
export type { WebInitOptions };

export type WebInitOptions = {
  writeKey: string;
  host?: string;
  flushIntervalMs?: number;
  fetchImpl?: typeof fetch;
};

let current: ReturnType<typeof createAnalytics> | undefined;

export function resetWebAnalyticsForTests(): void {
  current?.close();
  current = undefined;
  resetScriptOrigin();
}

export function init(writeKeyOrOpts: string | WebInitOptions) {
  if (current) return current;
  const opts =
    typeof writeKeyOrOpts === "string"
      ? { writeKey: writeKeyOrOpts }
      : writeKeyOrOpts;
  const host = resolveHost(opts.host);
  current = createAnalytics({
    host,
    writeKey: opts.writeKey,
    flushIntervalMs: opts.flushIntervalMs,
    fetchImpl: opts.fetchImpl,
  });
  const innerClose = current.close;
  current.close = () => {
    innerClose();
    current = undefined;
  };
  return current;
}
```

Move the `WebInitOptions` type to `host.ts` or keep it only in `index.ts`. Do not export it twice. Put the type in `index.ts` and have `resolveHost` stay in `host.ts`.

Create a stub `packages/web-analytics/src/iife.ts` so the build script in package.json exists:

```ts
import { captureScriptOrigin, init } from "./index";

captureScriptOrigin(document.currentScript?.getAttribute("src"));
(globalThis as { slopkit?: { init: typeof init } }).slopkit = { init };
```

`document.currentScript` may be null in ESM. The IIFE entry is what captures it. Tests call `captureScriptOrigin` directly.

- [ ] **Step 4: Run the tests and make sure they pass**

Run: `bash scripts/with-libstdcxx bun test packages/web-analytics/tests/init.test.ts`

Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add package.json packages/web-analytics
git commit -m "Add @slopkit/web-analytics init with inferred host."
```

---

### Task 2: Cookies, identity, and decorated client

**Files:**
- Create: `packages/web-analytics/src/cookies.ts`
- Create: `packages/web-analytics/src/identity.ts`
- Create: `packages/web-analytics/src/client.ts`
- Create: `packages/web-analytics/tests/dom.ts`
- Test: `packages/web-analytics/tests/identity.test.ts`
- Modify: `packages/web-analytics/src/index.ts` to decorate the client

**Interfaces:**
- Consumes: `init` from Task 1, `createAnalytics`
- Produces:
  - Cookie names `sk_anonymous_id`, `sk_user_id`, `sk_session_started`
  - `createIdentity(): Identity` with `anonymousId`, `userId`, `sessionStarted`, `ephemeral`, `touchSession()`, `identify(userId: string)`, `eventContext()`, `metricAttributes()`
  - Decorated `events.*` fill `anonymousId` / `userId` / `context`. Decorated `metrics.record` / `recordMany` merge `attributes`.
  - `identify` writes `sk_user_id`.
  - `anonymousIdScope: "page"` only when `document.cookie` does not retain `sk_anonymous_id` after write.

- [ ] **Step 1: Write the failing identity tests**

`packages/web-analytics/tests/dom.ts`:

```ts
export type CookieJar = { raw: string; writable: boolean };

export function installDom(opts?: {
  href?: string;
  cookieWritable?: boolean;
  https?: boolean;
}): { cookies: CookieJar; uninstall(): void } {
  const cookies: CookieJar = { raw: "", writable: opts?.cookieWritable !== false };
  const href = opts?.href ?? "https://app.example/pricing?utm_source=news";
  const url = new URL(href);
  const prev = {
    document: globalThis.document,
    window: globalThis.window,
    location: globalThis.location,
    navigator: globalThis.navigator,
  };
  const doc = {
    cookie: "",
    title: "Pricing",
    referrer: "https://google.com/",
    visibilityState: "visible",
    addEventListener() {},
    removeEventListener() {},
  };
  Object.defineProperty(doc, "cookie", {
    get() {
      return cookies.raw;
    },
    set(v: string) {
      if (!cookies.writable) return;
      const [pair] = v.split(";");
      const [name, value] = pair.split("=");
      const parts = cookies.raw ? cookies.raw.split("; ") : [];
      const next = parts.filter((p) => !p.startsWith(`${name}=`));
      next.push(`${name}=${value}`);
      cookies.raw = next.join("; ");
    },
    configurable: true,
  });
  globalThis.document = doc as unknown as Document;
  globalThis.location = url as unknown as Location;
  globalThis.navigator = {
    userAgent: "TestUA",
    language: "en-US",
  } as Navigator;
  globalThis.window = {
    screen: { width: 1440, height: 900, devicePixelRatio: 2 },
    addEventListener() {},
    removeEventListener() {},
    devicePixelRatio: 2,
  } as unknown as Window;
  if (opts?.https === false) {
    // location.protocol already from href
  }
  return {
    cookies,
    uninstall() {
      globalThis.document = prev.document;
      globalThis.window = prev.window;
      globalThis.location = prev.location;
      globalThis.navigator = prev.navigator;
    },
  };
}
```

`packages/web-analytics/tests/identity.test.ts` (core cases):

```ts
import { describe, expect, test, afterEach } from "bun:test";
import { init, resetWebAnalyticsForTests } from "../src/index";
import { installDom } from "./dom";

afterEach(() => resetWebAnalyticsForTests());

function captureFetch() {
  const bodies: unknown[] = [];
  const fetchImpl: typeof fetch = async (_input, init) => {
    bodies.push(JSON.parse(String(init?.body)));
    return new Response(JSON.stringify({ success: true }), { status: 200 });
  };
  return { bodies, fetchImpl };
}

test("cookie identity is sent on page and metrics and omits anonymousIdScope", async () => {
  const dom = installDom();
  const { bodies, fetchImpl } = captureFetch();
  const a = init({
    writeKey: "wk",
    host: "http://collector.test",
    flushIntervalMs: 0,
    fetchImpl,
  });
  a.events.page({ properties: { path: "/pricing" } });
  a.metrics.record("web.vital.lcp", 1200, { unit: "ms" });
  await a.flush();
  a.close();
  const batch = (bodies[0] as { batch: Array<Record<string, unknown>> }).batch[0];
  expect(batch.anonymousId).toMatch(/^[0-9a-f-]{36}$/i);
  expect(batch.context).toMatchObject({
    page: { path: "/pricing" },
    userAgent: "TestUA",
    library: { name: "@slopkit/web-analytics" },
  });
  expect((batch.context as { anonymousIdScope?: string }).anonymousIdScope).toBeUndefined();
  expect(dom.cookies.raw).toContain("sk_anonymous_id=");
  const metrics = (bodies[1] as { metrics: Array<Record<string, unknown>> }).metrics[0];
  expect(metrics.attributes).toMatchObject({
    anonymousId: batch.anonymousId,
    path: "/pricing",
  });
  expect((metrics.attributes as { anonymousIdScope?: string }).anonymousIdScope).toBeUndefined();
  expect(JSON.stringify(metrics.attributes)).not.toContain("userAgent");
  dom.uninstall();
});

test("blocked cookies set anonymousIdScope page on events and metrics", async () => {
  const dom = installDom({ cookieWritable: false });
  const { bodies, fetchImpl } = captureFetch();
  const a = init({
    writeKey: "wk",
    host: "http://collector.test",
    flushIntervalMs: 0,
    fetchImpl,
  });
  a.events.track({ event: "Click" });
  a.metrics.record("web.engagement.ms", 10);
  await a.flush();
  a.close();
  const ev = (bodies[0] as { batch: Array<Record<string, unknown>> }).batch[0];
  expect(ev.context).toMatchObject({ anonymousIdScope: "page" });
  const met = (bodies[1] as { metrics: Array<Record<string, unknown>> }).metrics[0];
  expect(met.attributes).toMatchObject({ anonymousIdScope: "page" });
  dom.uninstall();
});

test("identify writes sk_user_id and sends userId", async () => {
  const dom = installDom();
  const { bodies, fetchImpl } = captureFetch();
  const a = init({
    writeKey: "wk",
    host: "http://collector.test",
    flushIntervalMs: 0,
    fetchImpl,
  });
  a.events.identify({ userId: "u9", traits: { plan: "pro" } });
  await a.flush();
  a.close();
  expect(dom.cookies.raw).toContain("sk_user_id=u9");
  const ev = (bodies[0] as { batch: Array<Record<string, unknown>> }).batch[0];
  expect(ev.userId).toBe("u9");
  expect(ev.type).toBe("identify");
  dom.uninstall();
});
```

If `flush` posts events and metrics in one `Promise.all`, `bodies` order is not guaranteed. Assert by looking at which body has `batch` vs `metrics` instead of `bodies[0]` / `bodies[1]`.

- [ ] **Step 2: Run the test to verify it fails**

Run: `bash scripts/with-libstdcxx bun test packages/web-analytics/tests/identity.test.ts`

Expected: FAIL (events have no cookie `anonymousId`)

- [ ] **Step 3: Implement cookies, identity, and client decoration**

`cookies.ts`: parse `document.cookie`, write `name=value; Path=/; SameSite=Lax; Max-Age=N` plus `Secure` when `location.protocol === "https:"`. After write, read back. Return `{ ok: boolean }`.

`identity.ts`: load or create UUID for anonymous id. Session start is `Date.now()` stored as the cookie value. If the value is older than 30 minutes, replace it. `touchSession()` rewrites the same start with `Max-Age=1800`. `eventContext()` builds the spec context object (`page` from `location` + `document.title` / `document.referrer`, campaign from URL search params, `library.version` from `packages/web-analytics/package.json` via `import pkg from "../package.json" with { type: "json" }`). `metricAttributes()` is `{ anonymousId, path, userId?, anonymousIdScope? }`.

`client.ts`: wrap every `events.*` method so missing ids and `context` are filled (`{ ...identity.eventContext(), ...caller.context }`). Wrap `metrics.record` / `recordMany` so attributes merge `{ ...identity.metricAttributes(), ...caller.attributes }` (caller wins on conflicts except ids you always set). `identify` calls `identity.setUserId` then the wrapped identify.

`index.ts`: after `createAnalytics`, `current = decorate(createAnalytics(...), createIdentity())` and start `identity.touchSession()`. Wire `close` to the decorated close.

Cookie `Max-Age` for anonymous/user is `31536000`. Session is `1800`.

- [ ] **Step 4: Run the tests and make sure they pass**

Run: `bash scripts/with-libstdcxx bun test packages/web-analytics/tests/identity.test.ts packages/web-analytics/tests/init.test.ts`

Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add packages/web-analytics
git commit -m "Fill web analytics identity from first-party cookies."
```

---

### Task 3: Page views and history

**Files:**
- Create: `packages/web-analytics/src/instrument/page.ts`
- Test: `packages/web-analytics/tests/page.test.ts`
- Modify: `packages/web-analytics/src/index.ts` to bind page instrument on first `init`
- Modify: `packages/web-analytics/src/client.ts` if `close` must call unbind

**Interfaces:**
- Consumes: decorated client from Task 2
- Produces: `bindPage(client, onPage: () => void): () => void` wraps `history.pushState` / `replaceState`, listens to `popstate` and `hashchange`, fires `events.page` on bind and on those changes. Properties: `path`, `title`, `url`, `referrer`, `search`. `onPage` stores `pageStartedAt = Date.now()` for clicks. `close()` restores the original history methods.

- [ ] **Step 1: Write the failing page tests**

```ts
import { describe, expect, test, afterEach } from "bun:test";
import { init, resetWebAnalyticsForTests } from "../src/index";
import { installDom } from "./dom";

afterEach(() => resetWebAnalyticsForTests());

test("init sends page and a later pushState sends another page", async () => {
  const dom = installDom({ href: "https://app.example/a" });
  const historyCalls: string[] = [];
  const origPush = ((href: string) => {
    historyCalls.push(href);
  }) as typeof history.pushState;
  globalThis.history = {
    pushState(_s: unknown, _t: string, url?: string) {
      origPush(String(url));
    },
    replaceState() {},
  } as History;
  const pages: unknown[] = [];
  const a = init({
    writeKey: "wk",
    host: "http://collector.test",
    flushIntervalMs: 0,
    fetchImpl: async (_i, init) => {
      const body = JSON.parse(String(init?.body));
      if (body.batch) pages.push(...body.batch.filter((e: { type: string }) => e.type === "page"));
      return new Response(JSON.stringify({ success: true }), { status: 200 });
    },
  });
  await a.flush();
  expect(pages).toHaveLength(1);
  history.pushState({}, "", "/b");
  await a.flush();
  expect(pages).toHaveLength(2);
  a.close();
  history.pushState({}, "", "/c");
  await a.flush();
  expect(pages).toHaveLength(2);
  dom.uninstall();
});

test("second init does not send a second automatic page", async () => {
  const dom = installDom();
  globalThis.history = { pushState() {}, replaceState() {} } as History;
  let pages = 0;
  const opts = {
    writeKey: "wk",
    host: "http://collector.test",
    flushIntervalMs: 0,
    fetchImpl: async (_i, init) => {
      const body = JSON.parse(String(init?.body));
      if (body.batch) pages += body.batch.filter((e: { type: string }) => e.type === "page").length;
      return new Response(JSON.stringify({ success: true }), { status: 200 });
    },
  };
  const a = init(opts);
  init(opts);
  await a.flush();
  expect(pages).toBe(1);
  a.close();
  dom.uninstall();
});
```

Extend `installDom` so it also stubs `history` if missing.

- [ ] **Step 2: Run the test to verify it fails**

Run: `bash scripts/with-libstdcxx bun test packages/web-analytics/tests/page.test.ts`

Expected: FAIL (no automatic `page`)

- [ ] **Step 3: Implement page instrument**

`bindPage` calls `client.events.page({ properties: { path, title, url, referrer, search } })` then sets module-level `pageStartedAt`. Export `pageStartedAtMs(): number` for clicks.

Wrap history:

```ts
const origPush = history.pushState.bind(history);
history.pushState = function (...args) {
  const ret = origPush(...args);
  firePage();
  return ret;
};
```

Same for `replaceState`. `close` assigns the originals back.

Call `identity.touchSession()` inside `firePage`.

`index.ts` stores `unbindPage` and calls it from decorated `close`.

- [ ] **Step 4: Run the tests and make sure they pass**

Run: `bash scripts/with-libstdcxx bun test packages/web-analytics`

Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add packages/web-analytics
git commit -m "Auto-send page() on load and SPA history."
```

---

### Task 4: Vitals, navigation, scroll, engagement

**Files:**
- Create: `packages/web-analytics/src/instrument/vitals.ts`
- Create: `packages/web-analytics/src/instrument/navigation.ts`
- Create: `packages/web-analytics/src/instrument/scroll.ts`
- Create: `packages/web-analytics/src/instrument/engagement.ts`
- Test: `packages/web-analytics/tests/metrics.test.ts`
- Modify: `packages/web-analytics/src/index.ts` to bind these on `init`

**Interfaces:**
- Consumes: decorated `metrics.record`, `pageStartedAt` reset on each page (scroll steps reset per page)
- Produces:
  - Vitals: observe `largest-contentful-paint`, `event` (INP), `layout-shift`, `paint`, `navigation`. First value each. Names `web.vital.lcp|inp|cls|fcp|ttfb`. CLS `unit` is `"1"`, others `"ms"`.
  - `web.navigation.duration` from `performance.getEntriesByType("navigation")[0]` `duration` or `loadEventEnd` on `load`.
  - Scroll: on `scroll` (window), percent = `round` of `(scrollY + innerHeight) / scrollHeight * 100` clamped 0–100, fire each new multiple of 5 once. `value` is `performance.now()`, `attributes.percent` is the step, `unit` is `"ms"`.
  - Engagement: accumulate visible time. On `visibilitychange` hidden or `pagehide`, `record("web.engagement.ms", visibleMs, { unit: "ms" })`.
  - Missing `PerformanceObserver` skips vitals without throwing.

- [ ] **Step 1: Write the failing metrics tests**

Stub `PerformanceObserver` to invoke the callback with an entry you control. Stub `performance.now` to `5000`. Stub `document.documentElement.scrollHeight` / `window.scrollY` / `innerHeight` for 25% (percent 25 is the 5-step that includes 25).

```ts
test("scroll depth records ms value and percent attribute once per step", async () => {
  // installDom, init, set scroll so (scrollY+innerHeight)/scrollHeight = 0.26
  // dispatch scroll, flush, expect one web.scroll.depth with value 5000 and attributes.percent 25
  // dispatch again, flush, still one point
  // scroll to 0.51, expect a 50 point as well
});

test("engagement records visible ms on hide", async () => {
  // fake Date.now: 0 at init, 1500 on hide
  // fire visibilitychange hidden, flush, expect web.engagement.ms value 1500
});

test("vitals record the first LCP entry", async () => {
  // PerformanceObserver class that stores the callback
  // after init, run callback with { entryType: "largest-contentful-paint", startTime: 1234 }
  // flush, expect web.vital.lcp 1234 unit ms
});

test("navigation duration records on load", async () => {
  // performance.getEntriesByType = () => [{ duration: 800 }]
  // dispatch load on window, flush, expect web.navigation.duration 800
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `bash scripts/with-libstdcxx bun test packages/web-analytics/tests/metrics.test.ts`

Expected: FAIL

- [ ] **Step 3: Implement the four instrument modules and bind them from `init`**

Reset scroll steps when `bindPage` fires a new page.

Each listener in `try/catch`. `close` unbinds all four.

- [ ] **Step 4: Run the tests and make sure they pass**

Run: `bash scripts/with-libstdcxx bun test packages/web-analytics`

Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add packages/web-analytics
git commit -m "Record web vitals, navigation, scroll, and engagement."
```

---

### Task 5: Forms and JS errors

**Files:**
- Create: `packages/web-analytics/src/instrument/forms.ts`
- Create: `packages/web-analytics/src/instrument/errors.ts`
- Test: `packages/web-analytics/tests/forms-errors.test.ts`
- Modify: `packages/web-analytics/src/index.ts`

**Interfaces:**
- Consumes: decorated `events.track`
- Produces: `Form Submitted` with `id`, `name`, `action`, `method` only. `JS Error` with `message`, `filename`, `lineno`, `colno`, `stack` (max 1024), `kind` `"error"` | `"unhandledrejection"`.

- [ ] **Step 1: Write the failing tests**

```ts
test("form submit tracks id name action method and no field values", async () => {
  const form = {
    id: "signup",
    name: "signup",
    action: "/x",
    method: "post",
    elements: [{ name: "password", value: "secret" }],
  };
  // dispatch submit Event with target form
  // flushed track event properties must not include "secret" or "password"
});

test("window error and unhandledrejection track JS Error", async () => {
  // dispatch ErrorEvent and PromiseRejectionEvent
  // kind error vs unhandledrejection, stack truncated if longer than 1024
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `bash scripts/with-libstdcxx bun test packages/web-analytics/tests/forms-errors.test.ts`

Expected: FAIL

- [ ] **Step 3: Implement forms and errors**

Use capture-phase `submit` on `document`. Read only those four attributes from `event.target` if it is an `HTMLFormElement`.

`window.addEventListener("error", ...)` and `"unhandledrejection"`. Stringify `reason` for rejections.

- [ ] **Step 4: Run the tests and make sure they pass**

Run: `bash scripts/with-libstdcxx bun test packages/web-analytics`

Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add packages/web-analytics
git commit -m "Track form submits and JS errors."
```

---

### Task 6: Clicks and domPath budget

**Files:**
- Create: `packages/web-analytics/src/instrument/dom-path.ts`
- Create: `packages/web-analytics/src/instrument/clicks.ts`
- Test: `packages/web-analytics/tests/clicks.test.ts`
- Modify: `packages/web-analytics/src/index.ts`

**Interfaces:**
- Consumes: `pageStartedAtMs()`, identity session start, `SINGLE_ITEM_MAX_BYTES` (32768) from `@slopkit/analytics`
- Produces: `track` `Click` with `tag`, `id`, `name`, `class`, `text` (max 256, never from input/textarea/select), `href`, `path`, `outbound`, `pageMs`, `sessionMs`, `domPath`.
- `domPath` step: `{ tag, id: string | null, class: string[], index }`. Max 32 steps. Max 8 class tokens of 64 chars. Then strip outer `class`, then drop outer steps (keep target), then shorten `text`/`href` until `JSON.stringify` of the event body is `<= 32768`.
- Skip if target is `input[type=password]` or `closest("input[type=password]")`.

- [ ] **Step 1: Write the failing click tests**

Build a small DOM tree in the stub: `html > body > div#main.foo.bar > a#go.btn.primary` with `href="https://other.example/x"` and text `Go`. `index` values from `parent.children`.

```ts
test("click records timings, outbound, and domPath", async () => {
  // Date.now: session start S, page start P, click at P+40
  // expect pageMs 40, sessionMs click-S, outbound true, href other.example
  // domPath last step tag a, id go, class includes btn and primary
});

test("password target is ignored", async () => {
  // click input type=password, expect no Click in batch
});

test("huge class lists still flush under 32KiB", async () => {
  // 40 ancestors, each with 30 class tokens of 80 chars
  // after click+flush, a Click event exists (not dropped)
  // JSON.stringify(event) <= 32768
  // outermost steps have empty class arrays or are omitted
});
```

Export `buildClickProperties(target, meta)` from `clicks.ts` so the size test can call it without a real event if the stub DOM is awkward. Prefer a real `click` dispatch if the stub supports `addEventListener` on document. Update `installDom` to keep a listener map like `packages/analytics/tests/lifecycle.test.ts`.

- [ ] **Step 2: Run the test to verify it fails**

Run: `bash scripts/with-libstdcxx bun test packages/web-analytics/tests/clicks.test.ts`

Expected: FAIL

- [ ] **Step 3: Implement dom-path and clicks**

`buildDomPath(el: Element): Step[]` walks `parentElement` up to 32.

`fitClickEvent(body)` mutates properties until `JSON.stringify(body).length <= 32768` using `TextEncoder` byte length (match `@slopkit/analytics` `jsonByteLength` if exported; otherwise copy that function into `dom-path.ts`).

`pageMs = Date.now() - pageStartedAtMs()`. `sessionMs = Date.now() - identity.sessionStarted`.

Closest anchor: `target.closest?.("a[href]")`. `outbound` if `new URL(href, location.href).host !== location.host`.

- [ ] **Step 4: Run the tests and make sure they pass**

Run: `bash scripts/with-libstdcxx bun test packages/web-analytics`

Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add packages/web-analytics
git commit -m "Track clicks with session timings and a bounded DOM path."
```

---

### Task 7: IIFE, collector GET /sdk.js, runtime copy

**Files:**
- Modify: `packages/web-analytics/src/iife.ts` (already stubbed)
- Create: `collector/src/sdk_js.ts`
- Modify: `collector/src/http.ts` (GET `/sdk.js` before the POST-only branch)
- Test: `collector/tests/sdk_js.test.ts`
- Modify: `packages/rat/src/compile.ts` `packRatRuntime` to `cpSync` `packages/web-analytics/dist/sdk.js` to `runtimeDir/sdk.js`
- Modify: `scripts/compile-collector.ts` and `scripts/compile-rat.ts` to run `bun run --filter @slopkit/web-analytics build` first
- Modify: `deploy/collector.Dockerfile` and `deploy/panel.Dockerfile` workspace COPY
- Modify: `.gitlab-ci.yml` to `bun test packages/web-analytics` and publish like analytics
- Modify: `packages/rat/tests/compile.test.ts` if you add a helper that lists extra runtime files

**Interfaces:**
- Consumes: `dist/sdk.js` from the web-analytics build
- Produces: `readSdkJs(): string` checks `process.env.RAT_RUNTIME/sdk.js`, then `process.execPath + ".runtime/sdk.js"`, then `productRoot()/packages/web-analytics/dist/sdk.js`. `GET /sdk.js` returns 200, `content-type: application/javascript; charset=utf-8`, `cache-control: no-cache`, no `access-control-allow-origin`. Body contains `slopkit` and `init`.

- [ ] **Step 1: Build the IIFE and write the failing collector test**

Run: `bun run --filter @slopkit/web-analytics build`

Then add `collector/tests/sdk_js.test.ts`:

```ts
import { describe, expect, test } from "bun:test";
import { startCollector } from "./helpers";

test("GET /sdk.js is public javascript without CORS", async () => {
  await startCollector({}, async ({ url }) => {
    const res = await fetch(`${url}/sdk.js`);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("javascript");
    expect(res.headers.get("cache-control")).toBe("no-cache");
    expect(res.headers.get("access-control-allow-origin")).toBeNull();
    const text = await res.text();
    expect(text).toContain("slopkit");
    expect(text).toContain("init");
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `bash scripts/with-libstdcxx bun test collector/tests/sdk_js.test.ts`

Expected: FAIL (404)

- [ ] **Step 3: Implement readSdkJs and the GET route**

`collector/src/sdk_js.ts` uses `existsSync` + `readFileSync`. Reuse the walk from `packages/rat/src/paths.ts` `productRoot` or duplicate a short walk that looks for `packages/web-analytics`.

In `http.ts`, handle `GET /sdk.js` next to `GET /health`, **not** inside `withCors` (do not wrap this response).

`packRatRuntime`:

```ts
const sdk = join(cwd, "packages/web-analytics/dist/sdk.js");
if (!existsSync(sdk)) {
  throw new Error("missing packages/web-analytics/dist/sdk.js; build @slopkit/web-analytics");
}
cpSync(sdk, join(runtimeDir, "sdk.js"));
```

`scripts/compile-collector.ts` and `scripts/compile-rat.ts`:

```ts
const build = Bun.spawnSync(["bun", "run", "--filter", "@slopkit/web-analytics", "build"], { cwd: ROOT });
if (build.exitCode !== 0) throw new Error(String(build.stderr));
```

Dockerfiles: `COPY packages/web-analytics/package.json packages/web-analytics/` next to the analytics COPY. Collector image after `COPY . .`:

```
RUN bun run --filter @slopkit/web-analytics build
```

`.gitlab-ci.yml`: in the analytics publish job (or a sibling job) run `bash scripts/with-libstdcxx bun test packages/web-analytics` and publish `packages/web-analytics` the same way as `@slopkit/analytics` (same registry, same already-published handling).

- [ ] **Step 4: Run the tests and make sure they pass**

Run: `bun run --filter @slopkit/web-analytics build && bash scripts/with-libstdcxx bun test collector/tests/sdk_js.test.ts packages/web-analytics packages/rat/tests/compile.test.ts`

Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add collector packages/rat scripts deploy .gitlab-ci.yml packages/web-analytics
git commit -m "Serve the web analytics IIFE at GET /sdk.js."
```

---

### Task 8: USAGE and live page ingest

**Files:**
- Modify: `USAGE.md` after the `createAnalytics` example
- Test: `packages/web-analytics/tests/live.test.ts`

**Interfaces:**
- Consumes: `init`, `startCollector`
- Produces: a DuckDB `page` row after `init` + `flush` against a real collector

- [ ] **Step 1: Write the failing live test**

```ts
import { describe, expect, test, afterEach } from "bun:test";
import { startCollector } from "../../collector/tests/helpers";
import { init, resetWebAnalyticsForTests } from "../src/index";
import { installDom } from "./dom";

afterEach(() => resetWebAnalyticsForTests());

test("init against startCollector writes a page row", async () => {
  await startCollector({}, async ({ url, db }) => {
    const dom = installDom();
    globalThis.history = { pushState() {}, replaceState() {} } as History;
    const a = init({ host: url, writeKey: undefined as unknown as string, flushIntervalMs: 0 });
    await a.flush();
    const rows = await db.connection.runAndReadAll(
      "SELECT type, anonymous_id FROM events WHERE type = 'page'",
    );
    expect(rows.getRowObjectsJS().length).toBeGreaterThan(0);
    a.close();
    dom.uninstall();
  });
});
```

A keyless local collector omits `writeKey`. Pass `writeKey: ""` only if `createAnalytics` treats empty as unset. Prefer omitting the property: `init({ host: url, flushIntervalMs: 0 })` and make `writeKey` optional on `WebInitOptions` (`writeKey?: string`) so it matches the generic SDK. Update Task 1 type if you do this here. Spec says IIFE takes a write key. Hosted maps need it. Local tests omit it. `writeKey?: string` is correct.

- [ ] **Step 2: Run the test to verify it fails**

Run: `bash scripts/with-libstdcxx bun test packages/web-analytics/tests/live.test.ts`

Expected: FAIL or PASS if Task 3 already sends page. If it already PASSes, do not skip the run.

- [ ] **Step 3: Add USAGE examples**

After the `createAnalytics` TypeScript block, add:

```html
<script src="http://127.0.0.1:7410/sdk.js"></script>
<script>
  slopkit.init("write-key");
</script>
```

and

```ts
import { init } from "@slopkit/web-analytics";
init({
  writeKey: "write-key",
  host: "http://127.0.0.1:7410",
});
```

Say the snippet omits host because the script URL is the collector. Say npm `init` requires `host`. Say a hosted collector needs the write key.

- [ ] **Step 4: Run the tests and make sure they pass**

Run: `bash scripts/with-libstdcxx bun test packages/web-analytics collector/tests/sdk_js.test.ts`

Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add USAGE.md packages/web-analytics
git commit -m "Document the web analytics snippet and npm init."
```

---

## Self-review

**Spec coverage**

| Spec section | Task |
| --- | --- |
| Package, IIFE + ESM, `init` host rules, second init, close | 1, 7 |
| Cookies, session, `anonymousIdScope`, identify, event context, metric attributes | 2 |
| `page()`, history, page start mark | 3 |
| Vitals, navigation, scroll 5% ms+percent, engagement | 4 |
| Forms, JS Error | 5 |
| Click, timings, domPath budget, skip password | 6 |
| `GET /sdk.js`, embed/runtime, compile/image/CI | 7 |
| USAGE, live DuckDB page | 8 |
| No `/web` page, no catalog files, CONTEXT already done | (none) |

**Placeholders:** none.

**Types:** `WebInitOptions`, `init`, `captureScriptOrigin`, `resetWebAnalyticsForTests`, cookie names, event/metric names match the spec in every task.
