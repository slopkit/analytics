import { withErrorBoundary } from "./ErrorBoundary.tsx";
import { useCache } from "./useCache.ts";

const DEFAULT_FIELDS = ["min", "p50", "p99", "max"];

function KpiView(props: { query: string; fields?: string[]; unit?: string }) {
  const { rows, error } = useCache(props.query);
  if (error) return <p className="err">{error}</p>;
  if (!rows) return <p className="mute">Loading…</p>;
  const row = rows[0] ?? {};
  const fields = props.fields ?? DEFAULT_FIELDS.filter((f) => f in row);
  const unit = props.unit ?? "";
  return (
    <div className="stats">
      {fields.map((field) => (
        <div className="stat" key={field}>
          <div className="stat-k">{field === "p50" ? "P50" : field === "p99" ? "P99" : field[0]!.toUpperCase() + field.slice(1)}</div>
          <div className="stat-v">
            {row[field] == null ? "—" : `${Math.round(Number(row[field]))}${unit ? ` ${unit}` : ""}`}
          </div>
        </div>
      ))}
    </div>
  );
}

export const Kpi = withErrorBoundary(KpiView, "Kpi");
