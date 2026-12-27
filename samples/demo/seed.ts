export {};

const HOST = process.env.COLLECTOR_URL ?? "http://127.0.0.1:7410";
const NOTIFY = process.env.PANEL_NOTIFY_URL ?? "http://127.0.0.1:7411/internal/notify";
const INTERNAL_TOKEN = process.env.PANEL_INTERNAL_TOKEN ?? "panel-token";

const USERS = ["u1", "u2", "u3", "u4", "u5", "u6", "u7", "u8", "u9", "u10", "u11", "u12"];
const PAGES = [
  { path: "/", title: "Home" },
  { path: "/pricing", title: "Pricing" },
  { path: "/docs", title: "Docs" },
  { path: "/account", title: "Account" },
];
const BUTTONS = ["Start trial", "Save", "Upgrade", "Search"];
const PLANS = ["free", "pro", "team"];
const ROUTES = ["/v1/track", "/v1/metrics", "/health"];
const METHODS = ["GET", "POST"];
const SURFACES = ["web", "api"];

function mulberry32(seed: number) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const rand = mulberry32(20260914);
const pick = <T,>(xs: T[]) => xs[Math.floor(rand() * xs.length)]!;
const iso = (ms: number) => new Date(ms).toISOString();

async function post(path: string, body: unknown) {
  const res = await fetch(`${HOST}${path}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`${path} ${res.status} ${await res.text()}`);
}

const now = Date.now();
const week = 7 * 24 * 60 * 60 * 1000;
const events: Record<string, unknown>[] = [];
const metrics: Record<string, unknown>[] = [];

for (let i = 0; i < 180; i++) {
  const at = now - Math.floor(rand() * week);
  const userId = pick(USERS);
  const roll = rand();
  if (roll < 0.12) {
    events.push({
      type: "track",
      event: "Signed Up",
      userId,
      timestamp: iso(at),
      messageId: `seed-su-${i}`,
      properties: { plan: pick(PLANS) },
    });
  } else if (roll < 0.4) {
    const page = pick(PAGES);
    events.push({
      type: "track",
      event: "Button Clicked",
      userId,
      timestamp: iso(at),
      messageId: `seed-bc-${i}`,
      properties: { label: pick(BUTTONS), path: page.path },
    });
  } else {
    const page = pick(PAGES);
    events.push({
      type: "track",
      event: "Page Viewed",
      userId,
      timestamp: iso(at),
      messageId: `seed-pv-${i}`,
      properties: { path: page.path, title: page.title },
    });
  }
}

function durationMs() {
  const u = rand();
  const extra = u > 0.97 ? 1.35 : u > 0.9 ? 0.55 : 0;
  return Math.max(12, Math.round(Math.exp(3.85 + rand() * 1.05 + extra)));
}

for (let i = 0; i < 40; i++) {
  const at = now - Math.floor(rand() * week);
  metrics.push({
    name: "active.users",
    unit: "1",
    value: 1 + Math.floor(rand() * 12),
    time: iso(at),
    messageId: `seed-au-${i}`,
    attributes: { surface: pick(SURFACES) },
  });
}

for (let i = 0; i < 360; i++) {
  const at = now - Math.floor(rand() * week);
  metrics.push({
    name: "request.duration",
    unit: "ms",
    value: durationMs(),
    time: iso(at),
    messageId: `seed-rd-${i}`,
    attributes: { route: pick(ROUTES), method: pick(METHODS) },
  });
}

for (let i = 0; i < events.length; i += 50) {
  await post("/v1/batch", { batch: events.slice(i, i + 50) });
}
for (let i = 0; i < metrics.length; i += 40) {
  await post("/v1/metrics", { metrics: metrics.slice(i, i + 40) });
}

const notify = await fetch(NOTIFY, {
  method: "POST",
  headers: { "X-Internal-Token": INTERNAL_TOKEN },
});
if (!notify.ok && notify.status !== 204) {
  throw new Error(`notify ${notify.status}`);
}

console.log(`seeded ${events.length} events and ${metrics.length} metrics`);
