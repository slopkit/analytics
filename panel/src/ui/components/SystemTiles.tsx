import { useEffect, useState } from "react";
import { childRoutes } from "../../page_map.ts";
import { usePages } from "../page_loaders.ts";
import { cacheTileStats, eventsTileStats, inferTileStats } from "../../tile_stats.ts";
import { useCache } from "./useCache.ts";
import { Tile } from "./Tile.tsx";

function Stat({ label, value }: { label: string; value: string | number }) {
  return (
    <div>
      <div className="stat-k">{label}</div>
      <div className="stat-v">{value}</div>
    </div>
  );
}

export function EventsTile() {
  const { rows, error } = useCache<{ total: number; unique_names: number; last_24h: number }>("events_tile");
  const stats = rows?.[0] ? eventsTileStats({ total: Number(rows[0].total), uniqueNames: Number(rows[0].unique_names), last24h: Number(rows[0].last_24h) }) : null;
  return (
    <Tile href="/events" title="Events">
      {error ? <p className="err">{error}</p> : null}
      {stats ? (
        <>
          <Stat label="Total" value={stats.total} />
          <Stat label="Names" value={stats.uniqueNames} />
          <Stat label="Last 24h" value={stats.last24h} />
        </>
      ) : !error ? (
        <p className="mute">Loading…</p>
      ) : null}
    </Tile>
  );
}

export function MetricsTile() {
  const { rows, error } = useCache<{ unique_names: number }>("metrics_tile");
  const unique = rows?.[0] ? Number(rows[0].unique_names) : 0;
  return (
    <Tile href="/metrics" title="Metrics">
      {error ? <p className="err">{error}</p> : null}
      {rows ? <Stat label="Names" value={unique} /> : !error ? <p className="mute">Loading…</p> : null}
    </Tile>
  );
}

export function InferTile() {
  const [stats, setStats] = useState<ReturnType<typeof inferTileStats> | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    fetch("/api/infer")
      .then(async (res) => {
        if (!res.ok) throw new Error(`infer ${res.status}`);
        return res.json();
      })
      .then((data) => {
        if (!cancelled) setStats(inferTileStats(data));
      })
      .catch((err: Error) => {
        if (!cancelled) setError(err.message);
      });
    return () => {
      cancelled = true;
    };
  }, []);
  return (
    <Tile href="/infer" title="Infer">
      {error ? <p className="err">{error}</p> : null}
      {stats ? (
        <>
          <Stat label="Used" value={stats.namesWithUsed} />
          <Stat label="Unpromoted" value={stats.namesWithUsedUnpromoted} />
        </>
      ) : !error ? (
        <p className="mute">Loading…</p>
      ) : null}
    </Tile>
  );
}

export function CacheTile() {
  const [stats, setStats] = useState<ReturnType<typeof cacheTileStats> | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    fetch("/cache/index.json")
      .then(async (res) => {
        if (!res.ok) throw new Error(`cache ${res.status}`);
        return res.json();
      })
      .then((entries) => {
        if (!cancelled) setStats(cacheTileStats(entries));
      })
      .catch((err: Error) => {
        if (!cancelled) setError(err.message);
      });
    return () => {
      cancelled = true;
    };
  }, []);
  return (
    <Tile href="/cache" title="Cache">
      {error ? <p className="err">{error}</p> : null}
      {stats ? (
        <>
          <Stat label="Oldest success" value={stats.oldestSuccessAt ? new Date(stats.oldestSuccessAt).toLocaleString() : "never"} />
          <Stat label="Errors" value={stats.errorCount} />
        </>
      ) : !error ? (
        <p className="mute">Loading…</p>
      ) : null}
    </Tile>
  );
}

export function ReportsTile() {
  const { manifest } = usePages();
  return (
    <Tile href="/p" title="Reports">
      <Stat label="Pages" value={manifest.reports.length} />
    </Tile>
  );
}

export function HubTiles() {
  return (
    <div className="tile-grid">
      <EventsTile />
      <MetricsTile />
      <InferTile />
      <CacheTile />
      <ReportsTile />
    </div>
  );
}

export function DirectoryTiles({ route }: { route: string }) {
  const { manifest } = usePages();
  const items = childRoutes(manifest.reports, route);
  if (!items.length) return <p className="mute">No reports</p>;
  return (
    <div className="tile-grid">
      {items.map((item) => (
        <Tile key={item.href} href={item.href} title={item.title} />
      ))}
    </div>
  );
}
