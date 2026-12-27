import { useCallback, useEffect, useState } from "react";
import { withErrorBoundary } from "./ErrorBoundary.tsx";

type InferField = {
  key: string;
  type: string;
  used: boolean;
  promoted: boolean;
};

type InferSeriesPoint = { day: string; n: number };

type InferEvent = {
  event: string;
  count: number;
  lastSeen: string | null;
  series: InferSeriesPoint[];
  fields: InferField[];
};

type InferMetric = {
  name: string;
  count: number;
  lastSeen: string | null;
  series: InferSeriesPoint[];
  fields: InferField[];
};

type Infer = {
  events: InferEvent[];
  metrics: InferMetric[];
};

function fieldLabel(field: InferField) {
  const used = field.used ? "used" : "not used";
  const promoted = field.promoted ? "promoted" : "not promoted";
  return `${used}, ${promoted}`;
}

function fieldKind(field: InferField) {
  return `${field.used ? "used" : "idle"}-${field.promoted ? "in" : "out"}`;
}

function Sparkline({ series, label }: { series: InferSeriesPoint[]; label: string }) {
  const w = 96;
  const h = 28;
  const pad = 1;
  const max = Math.max(1, ...series.map((p) => p.n));
  const slot = (w - pad * 2) / Math.max(1, series.length);
  return (
    <svg
      className="spark"
      viewBox={`0 0 ${w} ${h}`}
      role="img"
      aria-label={`${label}: daily volume, last 14 days`}
    >
      {series.map((p, i) => {
        const bh = p.n === 0 ? 1.5 : (p.n / max) * (h - pad * 2);
        return (
          <rect
            key={p.day}
            x={pad + i * slot}
            y={h - pad - bh}
            width={Math.max(1.2, slot - 0.8)}
            height={bh}
            rx="1.2"
            fill="currentColor"
            opacity={p.n === 0 ? 0.22 : 0.92}
          />
        );
      })}
    </svg>
  );
}

function FieldChips({ fields }: { fields: InferField[] }) {
  if (!fields.length) return <span className="mute">no keys yet</span>;
  return (
    <ul className="field-list">
      {fields.map((field) => (
        <li key={field.key} className={`field-chip field-${fieldKind(field)}`} title={fieldLabel(field)}>
          <span className="field-key">{field.key}</span>
          <span className="field-stat">{fieldLabel(field)}</span>
        </li>
      ))}
    </ul>
  );
}

function fmtSeen(iso: string | null) {
  if (!iso) return "no rows";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "no rows";
  return `last ${d.toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  })}`;
}

function InferListView() {
  const [data, setData] = useState<Infer | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(() => {
    fetch("/api/infer")
      .then((r) => r.json())
      .then(setData)
      .catch((err: Error) => setError(err.message));
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  if (error) return <p className="err">{error}</p>;
  if (!data) return <p className="mute">Loading…</p>;

  return (
    <>
      <p className="infer-legend">
        <span className="field-chip field-used-in">
          <span className="field-key">path</span>
          <span className="field-stat">used, promoted</span>
        </span>
        <span className="field-chip field-used-out">
          <span className="field-key">email</span>
          <span className="field-stat">used, not promoted</span>
        </span>
        <span className="field-chip field-idle-in">
          <span className="field-key">source</span>
          <span className="field-stat">not used, promoted</span>
        </span>
        <span className="field-chip field-idle-out">
          <span className="field-key">campaign</span>
          <span className="field-stat">not used, not promoted</span>
        </span>
      </p>
      <InferTable
        title="Events"
        rows={data.events.map((row) => ({
          key: `event:${row.event}`,
          name: row.event,
          lastSeen: row.lastSeen,
          count: row.count,
          series: row.series,
          fields: row.fields,
          kind: "event" as const,
        }))}
        busy={busy}
        onPromote={(row) => promote(row.kind, row.name, row.fields, setBusy, load)}
      />
      <InferTable
        title="Metrics"
        rows={data.metrics.map((row) => ({
          key: `metric:${row.name}`,
          name: row.name,
          lastSeen: row.lastSeen,
          count: row.count,
          series: row.series,
          fields: row.fields,
          kind: "metric" as const,
        }))}
        busy={busy}
        onPromote={(row) => promote(row.kind, row.name, row.fields, setBusy, load)}
      />
    </>
  );
}

type TableRow = {
  key: string;
  name: string;
  lastSeen: string | null;
  count: number;
  series: InferSeriesPoint[];
  fields: InferField[];
  kind: "event" | "metric";
};

function InferTable(props: {
  title: string;
  rows: TableRow[];
  busy: string | null;
  onPromote: (row: TableRow) => void;
}) {
  return (
    <section className="infer-block">
      <h2>{props.title}</h2>
      {props.rows.length === 0 ? (
        <p className="mute">None yet.</p>
      ) : (
        <table className="infer-table">
          <thead>
            <tr>
              <th>Name</th>
              <th>Volume</th>
              <th>Fields</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {props.rows.map((row) => {
              const fresh = row.fields.some((f) => f.used && !f.promoted);
              return (
                <tr key={row.key}>
                  <td>
                    <div className="infer-name">{row.name}</div>
                    <div className="mute infer-seen">{fmtSeen(row.lastSeen)}</div>
                  </td>
                  <td>
                    <div className="infer-vol">
                      <Sparkline series={row.series} label={row.name} />
                      <span className="infer-n">{row.count}</span>
                    </div>
                  </td>
                  <td>
                    <FieldChips fields={row.fields} />
                  </td>
                  <td className="infer-action">
                    <button
                      type="button"
                      className={fresh ? "btn-promote" : "btn-quiet"}
                      disabled={props.busy === row.key}
                      onClick={() => props.onPromote(row)}
                    >
                      {props.busy === row.key ? "Promoting…" : "Promote"}
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </section>
  );
}

async function promote(
  kind: "event" | "metric",
  name: string,
  fields: InferField[],
  setBusy: (key: string | null) => void,
  reload: () => void,
) {
  const key = `${kind}:${name}`;
  setBusy(key);
  try {
    const keys = Object.fromEntries(
      fields.filter((f) => f.used || f.promoted).map((f) => [f.key, f.type]),
    );
    await fetch("/api/promote", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ kind, name, keys }),
    });
    reload();
  } finally {
    setBusy(null);
  }
}

export const InferList = withErrorBoundary(InferListView, "InferList");
