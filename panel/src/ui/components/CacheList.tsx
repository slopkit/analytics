import { useCallback, useEffect, useState } from "react";
import { withErrorBoundary } from "./ErrorBoundary.tsx";

type RepoCommit = {
  sha: string;
  date: string;
  title: string;
};

type RepoStatus = {
  local: RepoCommit | null;
  remote: RepoCommit | null;
  behind: boolean;
};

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

function commitLine(commit: RepoCommit | null, empty: string) {
  if (!commit) return empty;
  const short = commit.sha.slice(0, 8);
  const when = (() => {
    const t = Date.parse(commit.date);
    return Number.isNaN(t) ? commit.date : new Date(t).toLocaleString();
  })();
  return `${short} · ${when} · ${commit.title}`;
}

function CacheListView() {
  const [rows, setRows] = useState<CacheRow[] | null>(null);
  const [repo, setRepo] = useState<RepoStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const loadRepo = useCallback(() => {
    fetch("/api/repo")
      .then(async (res) => {
        if (!res.ok) throw new Error(`repo ${res.status}`);
        return res.json() as Promise<RepoStatus>;
      })
      .then(setRepo)
      .catch((err: Error) => setError(err.message));
  }, []);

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
    loadRepo();
  }, [load, loadRepo]);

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

  async function pullRepo() {
    setBusy("repo");
    try {
      const res = await fetch("/api/repo/pull", { method: "POST" });
      if (!res.ok) throw new Error(await res.text());
      const next = (await res.json()) as RepoStatus;
      const changed = repo?.local?.sha && next.local?.sha && repo.local.sha !== next.local.sha;
      setRepo(next);
      setError(null);
      if (changed) window.location.reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  }

  return (
    <section className="infer-block">
      <div className="repo-status">
        <p>
          <span className="stat-k">This clone</span>
          <span className="mono">{commitLine(repo?.local ?? null, "no git repo")}</span>
        </p>
        <p>
          <span className="stat-k">Origin</span>
          <span className="mono">{commitLine(repo?.remote ?? null, "unknown")}</span>
        </p>
        <p>
          <button type="button" className="btn-quiet" disabled={busy !== null} onClick={() => void pullRepo()}>
            {busy === "repo" ? "Pulling…" : "Pull"}
          </button>
          {repo?.behind ? <span className="mute"> Origin is ahead.</span> : null}
        </p>
      </div>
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
