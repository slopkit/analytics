export function eventsTileStats(row: { total: number; uniqueNames: number; last24h: number }) {
  return { total: row.total, uniqueNames: row.uniqueNames, last24h: row.last24h };
}

export function metricsTileStats(rows: { name: string }[]) {
  return { uniqueNames: new Set(rows.map((r) => r.name)).size };
}

export function inferTileStats(data: {
  events: { event: string; fields: { used: boolean; promoted: boolean }[] }[];
  metrics: { name: string; fields: { used: boolean; promoted: boolean }[] }[];
}) {
  const names = [
    ...data.events.map((e) => ({ name: e.event, fields: e.fields })),
    ...data.metrics.map((m) => ({ name: m.name, fields: m.fields })),
  ];
  return {
    namesWithUsed: names.filter((n) => n.fields.some((f) => f.used)).length,
    namesWithUsedUnpromoted: names.filter((n) => n.fields.some((f) => f.used && !f.promoted)).length,
  };
}

export function cacheTileStats(entries: { status: string; lastSuccessAt: string | null }[]) {
  const successes = entries.map((e) => e.lastSuccessAt).filter((t): t is string => Boolean(t)).sort();
  return {
    oldestSuccessAt: successes[0] ?? null,
    errorCount: entries.filter((e) => e.status === "error").length,
  };
}
