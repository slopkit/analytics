import { lazy, Suspense } from "react";
import { withErrorBoundary } from "./ErrorBoundary";
import { useCache } from "./useCache";
import type { ChartSeries, ChartViewProps } from "./ChartView";

const ChartView = lazy(() => import("./ChartView"));

export type { ChartSeries };

function ChartShell(props: Omit<ChartViewProps, "rows">) {
  const { rows, error } = useCache(props.query);
  if (error) return <p className="err">{error}</p>;
  if (!rows) return <p className="mute">Loading…</p>;
  return (
    <Suspense fallback={<div className="chart-card"><p className="mute">Loading…</p></div>}>
      <ChartView {...props} rows={rows} />
    </Suspense>
  );
}

export const Chart = withErrorBoundary(ChartShell, "Chart");
