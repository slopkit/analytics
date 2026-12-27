import { withErrorBoundary } from "./ErrorBoundary.tsx";
import { useCache } from "./useCache.ts";

function DataTableView(props: {
  query: string;
  columns: Array<{ key: string; label: string; mono?: boolean }>;
  limit?: number;
}) {
  const { rows, error } = useCache(props.query);
  if (error) return <p className="err">{error}</p>;
  if (!rows) return <p className="mute">Loading…</p>;
  const shown = props.limit ? rows.slice(0, props.limit) : rows;
  if (!shown.length) return <p className="mute">No rows.</p>;
  return (
    <table>
      <thead>
        <tr>
          {props.columns.map((c) => (
            <th key={c.key}>{c.label}</th>
          ))}
        </tr>
      </thead>
      <tbody>
        {shown.map((row, i) => (
          <tr key={i}>
            {props.columns.map((c) => {
              const v = row[c.key];
              const text = typeof v === "object" && v !== null ? JSON.stringify(v) : String(v ?? "");
              return (
                <td key={c.key} className={c.mono ? "mono" : undefined}>
                  {text}
                </td>
              );
            })}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export const DataTable = withErrorBoundary(DataTableView, "DataTable");
