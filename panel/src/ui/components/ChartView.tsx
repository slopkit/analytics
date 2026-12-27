import ReactEChartsCore from "echarts-for-react/esm/core";
import { echarts } from "../echarts.ts";
import { asTime } from "./useCache.ts";

const COLORS = {
  ink: "#1c1916",
  mute: "#6b6258",
  min: "#8aa38f",
  p50: "#2f4a3c",
  p99: "#c4842a",
  max: "#8a3b2b",
  paper: "#fffdf8",
  line: "#e2d8c8",
  series: ["#2f4a3c", "#c4842a", "#3d6b8c", "#8a3b2b", "#6b6258"],
};

export type ChartSeries = { name: string; y: string; color?: string };

export type ChartViewProps = {
  query: string;
  type?: "line" | "bar";
  x: string;
  xType?: "time" | "category";
  y?: string;
  series?: ChartSeries[];
  splitBy?: string;
  unit?: string;
  rows: Array<Record<string, unknown>>;
};

function pivot(
  rows: Array<Record<string, unknown>>,
  x: string,
  splitBy: string,
  y: string,
  xType: "time" | "category",
) {
  const byX = new Map<string, Record<string, unknown>>();
  for (const row of rows) {
    const key = String(row[x]);
    const point = byX.get(key) ?? {
      [x]: xType === "time" ? asTime(row[x]) : row[x],
    };
    point[`${y}:${String(row[splitBy])}`] = row[y];
    byX.set(key, point);
  }
  return [...byX.values()];
}

export default function ChartView(props: ChartViewProps) {
  if (!props.rows.length) return <p className="mute">No rows.</p>;

  const series: ChartSeries[] =
    props.series ??
    (props.splitBy
      ? [...new Set(props.rows.map((r) => String(r[props.splitBy!])))].map((name) => ({
          name,
          y: `${props.y ?? "n"}:${name}`,
        }))
      : props.y
        ? [{ name: props.y, y: props.y }]
        : []);
  const xType = props.xType ?? "category";
  const source = props.splitBy
    ? pivot(props.rows, props.x, props.splitBy, props.y ?? "n", xType)
    : props.rows.map((row) => ({
        ...row,
        [props.x]: xType === "time" ? asTime(row[props.x]) : row[props.x],
      }));

  const option = {
    color: COLORS.series,
    textStyle: { color: COLORS.ink, fontFamily: 'ui-rounded, "Segoe UI", sans-serif' },
    grid: { left: 48, right: 20, top: 36, bottom: xType === "time" ? 48 : 32 },
    tooltip: {
      trigger: "axis",
      backgroundColor: COLORS.paper,
      borderColor: COLORS.line,
      textStyle: { color: COLORS.ink },
    },
    legend: { top: 0, textStyle: { color: COLORS.mute } },
    dataset: { source },
    xAxis: {
      type: xType,
      axisLine: { lineStyle: { color: COLORS.line } },
      axisLabel: { color: COLORS.mute },
    },
    yAxis: {
      type: "value",
      name: props.unit,
      splitLine: { lineStyle: { color: COLORS.line } },
      axisLabel: { color: COLORS.mute },
    },
    dataZoom: xType === "time" ? [{ type: "inside" }, { type: "slider", height: 18, bottom: 8 }] : undefined,
    series: series.map((s) => ({
      name: s.name,
      type: props.type ?? "line",
      encode: { x: props.x, y: s.y },
      symbol: props.type === "bar" ? undefined : "none",
      itemStyle: {
        color: s.color,
        borderRadius: props.type === "bar" ? [8, 8, 0, 0] : undefined,
      },
      areaStyle:
        s.y === "p50" && (props.type ?? "line") === "line"
          ? { color: "rgba(47,74,60,0.10)" }
          : undefined,
    })),
  };

  return (
    <div className="chart-card">
      <ReactEChartsCore
        echarts={echarts}
        option={option}
        notMerge
        opts={{ renderer: "svg" }}
        style={{ height: 320 }}
      />
    </div>
  );
}
