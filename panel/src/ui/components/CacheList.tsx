import { useCallback, useEffect, useState } from "react";
import { withErrorBoundary } from "./ErrorBoundary";

type CacheRow = {
  name: string;
  generation: number;
  bytes: number;
  rows: number;
  status: "ok" | "error";
  lastAttemptAt: string;
  lastSuccessAt: string | null;
  lastError: string | null;
};

function when(iso: string | null | undefined) {
  if (!iso) return "never";
  const t = Date.parse(iso);
  return Number.isNaN(t) ? iso : new Date(t).toLocaleString();
}

function CacheListView() {
  const [rows, setRows] = useState<CacheRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(() => {
    fetch("/cache/index.json")
      .then(async (res) => {
        if (!res.ok) throw new Error(`index ${res.status}`);
        return res.json() as Promise<CacheRow[]>;
      })
      .then((data) => {
        setRows(data);
        setError(null);
      })
      .catch((err: Error) => setError(err.message));
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  async function run(path: string, key: string) {
    setBusy(key);
    try {
      const res = await fetch(path, { method: "POST" });
      if (!res.ok) throw new Error(`${path} ${res.status}`);
      setRows((await res.json()) as CacheRow[]);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  }

  return (
    <section className="infer-block">
      <p>
        <button
          type="button"
          className="btn-promote"
          disabled={busy !== null}
          onClick={() => void run("/api/cache/refresh", "all")}
        >
          {busy === "all" ? "Refreshing…" : "Refresh all"}
        </button>
      </p>
      {error ? <p className="err">{error}</p> : null}
      {rows === null && !error ? <p className="mute">Loading…</p> : null}
      {rows && rows.length === 0 ? <p className="mute">No named queries yet.</p> : null}
      {rows && rows.length > 0 ? (
        <table className="infer-table">
          <thead>
            <tr>
              <th>Query</th>
              <th>Status</th>
              <th>Last attempt</th>
              <th>Last success</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.name}>
                <td>
                  <span className="infer-name mono">{row.name}</span>
                  <div className="mute infer-seen">
                    gen {row.generation} · {row.rows} rows
                  </div>
                  {row.lastError ? <div className="err">{row.lastError}</div> : null}
                </td>
                <td>{row.status === "ok" ? "ok" : <span className="err">error</span>}</td>
                <td>{when(row.lastAttemptAt)}</td>
                <td>{when(row.lastSuccessAt)}</td>
                <td className="infer-action">
                  <button
                    type="button"
                    className="btn-quiet"
                    disabled={busy !== null}
                    onClick={() => void run(`/api/cache/refresh/${row.name}`, row.name)}
                  >
                    {busy === row.name ? "Refreshing…" : "Refresh"}
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : null}
    </section>
  );
}

export const CacheList = withErrorBoundary(CacheListView, "CacheList");
