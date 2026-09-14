# ECharts + React for the panel

Researched 2026-09-13 against Apache ECharts first-party handbook and GitHub, npm registry metadata, wrapper READMEs / `package.json` / issues, ecomfe extension repos, Evidence docs, and Apache Superset source. Blog roundups were not used as sources.

**Decision (2026-09-13).** Use Apache ECharts 6 (`echarts@6.1.0`) and drop it into MDX through `echarts-for-react` (still the default React wrapper). Pass a raw `option`. Bind DuckDB rows as `dataset.source` plus `series.encode`. Do not adopt a dashboard kit, do not extract Superset's ECharts plugins, and do not pull Evidence as a library. KPI numbers and tables stay ordinary React, not ECharts. Skip `echarts-gl`, wordcloud, and liquidfill for v1. Prefer DuckDB SQL for histograms and percentiles over `echarts-stat`.

## Official ECharts

Apache does not ship a first-party React component. The handbook get-started path is a DOM node, `echarts.init`, and `setOption`. The import tutorial is `import * as echarts from 'echarts'` or the tree-shakeable `echarts/core` + `echarts.use([...])`. The help page lists API, option manual, handbook, FAQ, and GitHub issues. None of those pages name a React package. ([get started](https://echarts.apache.org/handbook/en/get-started), [import](https://echarts.apache.org/handbook/en/basics/import/), [help](https://echarts.apache.org/handbook/en/basics/help/))

The Apache repo README lists a Vue wrapper (`vue-echarts` from ecomfe) under Extensions. It does not list a React wrapper. That is the official-adjacent story: Vue has an ecomfe component Apache points at; React does not. ([apache/echarts README](https://github.com/apache/echarts))

Current core package, 2026-09-13:

| | |
| --- | --- |
| npm | `echarts@6.1.0` ([npm](https://www.npmjs.com/package/echarts)) |
| License | Apache-2.0 ([LICENSE](https://github.com/apache/echarts/blob/master/LICENSE)) |
| Last npm update | 2026-05-19 |
| Weekly downloads (npm page) | ~3.7M |
| GitHub | [apache/echarts](https://github.com/apache/echarts) — 67,310 stars, last push 2026-09-12 |
| Types | First-party TypeScript. `ComposeOption<...>` from `echarts/core` plus `*SeriesOption` / `*ComponentOption`. No `@types/echarts` needed. ([import](https://echarts.apache.org/handbook/en/basics/import/)) |
| Renderer dep | `zrender@6.1.0` |

v6 is a real major. Default theme changed. Runtime `setTheme` exists (no dispose/re-init). Dark mode is `echarts.init(dom, 'dark')` or `chart.setTheme(isDark ? 'dark' : 'default')`. Keep v5 look with `echarts/theme/v5.js`. New series include chord, beeswarm, jitter, broken axis, and a matrix coordinate system. ([v6 features](https://echarts.apache.org/handbook/en/basics/release-note/v6-feature/), [v6 upgrade](https://echarts.apache.org/handbook/en/basics/release-note/v6-upgrade-guide/), [style / theme](https://echarts.apache.org/handbook/en/concepts/style/))

### Dataset and transforms

Since ECharts 4, the intended data path is `dataset`, not `series.data` for tabular charts. `dataset.source` accepts a 2D array (header row + rows) or an array of objects. `series.encode` maps column names to axes. Multiple series reuse one dataset. ([dataset](https://echarts.apache.org/handbook/en/concepts/dataset/))

That is the SQL-result shape. A DuckDB page query that returns `{ ts, event, n }` rows can go straight into `dataset.source` without pivoting in JS.

Transforms (ECharts 5+) are extra `dataset` entries with `transform.type`. Built-in: `filter`, `sort`. External transforms register with `echarts.registerTransform` and use a namespace (`ecStat:histogram`). Tree-shake builds must import `DatasetComponent` and `TransformComponent`. ([data transform](https://echarts.apache.org/handbook/en/concepts/data-transform/), [import](https://echarts.apache.org/handbook/en/basics/import/))

### Interaction, overlay, export, a11y

Official components (option manual + online builder), not extra packages:

- **dataZoom** — slider / inside zoom on time and category axes. `datazoom` event. ([axis](https://echarts.apache.org/handbook/en/concepts/axis/), [events](https://echarts.apache.org/handbook/en/concepts/event/), [builder](https://echarts.apache.org/en/builder.html))
- **brush** — region select. Listed as a first-party component. ([builder](https://echarts.apache.org/en/builder.html))
- **graphic** — overlay shapes and text on the canvas. Used for custom marks and drag handles. ([drag](https://echarts.apache.org/handbook/en/how-to/interaction/drag/), [builder](https://echarts.apache.org/en/builder.html))
- **PNG / data URL** — `chart.getDataURL()`. With animation, wait for the `rendered` event or set `animation: false`. ([data transition](https://echarts.apache.org/handbook/en/how-to/animation/transition/))
- **SSR** — SVG string via `echarts.init(null, null, { renderer: 'svg', ssr: true, width, height })` then `renderToSVGString()` (v5.3+). Canvas SSR uses `node-canvas`. v5.5+ has a <4KB client hydrate runtime for legend toggles. Not a React story. ([SSR](https://echarts.apache.org/handbook/en/how-to/cross-platform/server/))
- **SVG vs canvas** — `echarts.init(dom, theme, { renderer: 'svg' | 'canvas' })`. Canvas for large series / heatmaps. SVG for many instances and print. Tree-shake builds must import `CanvasRenderer` or `SVGRenderer`. ([canvas vs SVG](https://echarts.apache.org/handbook/en/best-practices/canvas-vs-svg/))
- **Aria** — off by default. Tree-shake builds must `echarts.use(AriaComponent)`. Then `aria.show: true` writes an `aria-label` on the chart DOM. Decals via `aria.decal`. ([aria](https://echarts.apache.org/handbook/en/best-practices/aria/))

Built-in series we already care about (no extension): line, bar, pie, scatter, heatmap, boxplot, funnel, sankey, calendar, custom. The online builder lists them as core chart types. ([builder](https://echarts.apache.org/en/builder.html))

### Geo

v5 removed built-in GeoJSON (`echarts/map`). The download-maps page says ECharts does not ship map data. You register GeoJSON or SVG with `echarts.registerMap` after importing `MapChart` or `GeoComponent`. SVG base maps work since 5.1. ([v5 upgrade](https://echarts.apache.org/handbook/en/basics/release-note/v5-upgrade-guide/), [download maps](https://echarts.apache.org/download-map), [5.3 registerMap](https://echarts.apache.org/handbook/en/basics/release-note/5-3-0/), [SVG base map](https://echarts.apache.org/handbook/en/how-to/component-types/geo/svg-base-map/))

## Thin React wrappers

No Apache-endorsed React successor appeared in 2025–2026. The package Apache names is Vue-only. Usage still concentrates on `echarts-for-react`.

Weekly npm downloads for 2026-09-05–2026-09-11 from the [npm downloads API](https://api.npmjs.org/downloads/point/last-week/echarts-for-react):

| Package | Weekly dl | Latest | Last npm | Last git push | Stars | License | React peer | ECharts peer |
| --- | ---: | --- | --- | --- | ---: | --- | --- | --- |
| [echarts-for-react](https://github.com/hustcc/echarts-for-react) | 1,004,198 | 3.0.6 | 2026-01-21 | 2026-01-21 | 5,006 | MIT | `^15 \|\| >=16` | `^3 \|\| ^4 \|\| ^5 \|\| ^6` |
| [@kbox-labs/react-echarts](https://github.com/hugocxl/react-echarts) | 6,567 | 1.4.2 | 2024-12-20 | 2025-01-17 | 128 | MIT | `>=16` | `^5` only |
| [react-echarts-library](https://github.com/yerzhansa/react-echarts-library) | 406 | 1.3.1 | 2025-12-19 | (small) | — | MIT | `^16.8–^19` | `^5.4 \|\| ^6` |
| [react-use-echarts](https://github.com/chensid/react-use-echarts) | 194 | 3.1.10 | 2026-09-09 | 2026-09-13 | 5 | MIT | `^19.2` | `^6` |

None of these accept a dataframe. All pass an ECharts `option` (or flatten `option` keys as props).

### `echarts-for-react` (hustcc) — still the default

[hustcc/echarts-for-react](https://github.com/hustcc/echarts-for-react). MIT. TypeScript. This is the wrapper people mean.

Props map 1:1 onto `echarts.init` / `setOption` ([README](https://github.com/hustcc/echarts-for-react/blob/master/README.md), [setOption API](https://echarts.apache.org/api.html#echartsInstance.setOption)):

| Prop | Role |
| --- | --- |
| `option` | Required ECharts option |
| `notMerge` | `setOption` not-merge (default `false`) |
| `replaceMerge` | `setOption` replaceMerge |
| `lazyUpdate` | `setOption` lazyUpdate |
| `theme` | `echarts.init` theme name (register first) |
| `opts` | `echarts.init` opts, including `opts.renderer: 'svg' \| 'canvas'` |
| `onEvents` | `{ click, legendselectchanged, datazoom, ... }` |
| `onChartReady` | instance callback |
| `showLoading` / `loadingOption` | `showLoading` |
| `autoResize` | window resize (default `true`) |
| `style` | container; default height `300px` |

Imperative API is `ref.getEchartsInstance()`, then any ECharts method (`getDataURL`, `resize`, `dispatchAction`). Tree-shake path: `echarts-for-react/lib/core` (or `/esm/core`) plus you pass a modular `echarts` object after `echarts.use([...])`. Next.js needs `transpilePackages: ['echarts', 'zrender']`.

Peers allow ECharts 6 and React 19 (`>=16`). DevDependency is `echarts@^6`. Runtime deps: `size-sensor`, `fast-deep-equal`. ([package.json](https://github.com/hustcc/echarts-for-react/blob/master/package.json), [npm 3.0.6](https://registry.npmjs.org/echarts-for-react/latest))

It is maintained enough (3.0.6 in Jan 2026) but not quiet. Open issues that matter for a local panel:

- **CJS interop / React 19 / Vite.** No `exports` map. `import '.../lib/core'` always hits CJS. Vite can hand you `{ default: Component }`. Workaround: import `echarts-for-react/esm/core` or unwrap `.default`. ([issue 619](https://github.com/hustcc/echarts-for-react/issues/619), opened 2026-03-19, still open 2026-07-03)
- **Strict Mode / unmount.** `size-sensor` `disconnect` on dispose. Reported on React 18 Strict Mode and React 19 + ECharts 6. ([issue 522](https://github.com/hustcc/echarts-for-react/issues/522), [issue 617](https://github.com/hustcc/echarts-for-react/issues/617))
- **Fast mount/unmount race** (`getAttribute` on null). Open PR with guards, not merged as of 2026-04-21. ([issue 620](https://github.com/hustcc/echarts-for-react/issues/620), [PR 621](https://github.com/hustcc/echarts-for-react/pull/621))

Use it. Import the ESM core. Treat `option` as a memoized value so `setOption` does not reset zoom.

### `react-use-echarts` (chensid) — modern, unused

[chensid/react-use-echarts](https://github.com/chensid/react-use-echarts). MIT. Hook + `<EChart>`. Written for React 19.2 (`useEffectEvent`) and ECharts 6. Claims StrictMode-safe instance cache, `ResizeObserver`, `lazyInit`, `group` (chart connect), `onError`, `setOptionOpts: { notMerge, lazyUpdate }`, `opts` for renderer. ESM-only since 1.3. CSR only: "ECharts needs a live DOM; SSR is not supported." Full preset is ~370 KB gzip with ECharts 6.1 if you call `registerEchartsFull()`. ([README](https://github.com/chensid/react-use-echarts/blob/main/README.md), [npm 3.1.10](https://registry.npmjs.org/react-use-echarts/latest))

Five GitHub stars. 194 weekly downloads. Do not make this the product dependency. Steal the API if we later replace hustcc with a 50-line local hook.

### `@kbox-labs/react-echarts` — nicer JSX, stale for v6

[hugocxl/react-echarts](https://github.com/hugocxl/react-echarts), published as `@kbox-labs/react-echarts`. Flattens option keys (`xAxis`, `series`) as component props. Last npm release 2024-12-20. Last git push 2025-01-17. Peer is `echarts@^5` only. Not a 2026 successor. ([npm](https://www.npmjs.com/package/@kbox-labs/react-echarts), [repo](https://api.github.com/repos/hugocxl/react-echarts))

### Others

`react-echarts-library` (yerzhansa): claims React 16.8–19 and ECharts 5/6, `/core` tree-shake, 406 weekly downloads. Too small to trust. ([README](https://github.com/yerzhansa/react-echarts-library/blob/main/README.md))

`@imlunahey/react-echarts`: thin `Chart` + `/core`, React >=19. Inspired by hustcc. No meaningful usage compared with hustcc.

`rc-echart`: compositional `<Line>`, `<Bar>` children. Not a maintained mainstream package.

A local 50–80 line wrapper (`useRef` + `echarts.init` + `ResizeObserver` + `setOption`) is a real alternative if hustcc's CJS / Strict Mode issues bite. The official API is small enough.

## Extensions

Apache's own extension list ([README](https://github.com/apache/echarts)):

| Package | What | Version / freshness | Fit |
| --- | --- | --- | --- |
| [echarts-stat](https://github.com/ecomfe/echarts-stat) | histogram, regression, clustering as `ecStat:*` transforms | npm `1.2.0` last published 2020-11-03; npm updated 2022-06-16; last git push 2024-03-12; ~37k weekly dl; BSD on npm | Official handbook example. Stale. Prefer DuckDB `histogram` / `quantile` in SQL. Register later only for client-side regression overlays. ([handbook](https://echarts.apache.org/handbook/en/concepts/data-transform/), [npm](https://registry.npmjs.org/echarts-stat/latest), [repo](https://api.github.com/repos/ecomfe/echarts-stat)) |
| [echarts-gl](https://github.com/ecomfe/echarts-gl) | 3D / globe / WebGL | `2.1.0`, npm updated 2026-05-28, peer `echarts@^5.1.2 \|\| ^6`, ~56k weekly | Skip. We do not need 3D. ([npm](https://www.npmjs.com/package/echarts-gl)) |
| [echarts-wordcloud](https://github.com/ecomfe/echarts-wordcloud) | `series.type: 'wordCloud'` | `2.1.0` (2022-11-24), peer `echarts@^5.0.1` only, ~63k weekly | Skip. Peer is ECharts 5. README: `@2` is for echarts@5. |
| [echarts-liquidfill](https://github.com/ecomfe/echarts-liquidfill) | percentage blob | `3.1.0`, npm updated 2022-06-16, peer `echarts@^5.0.1`, ~11k weekly | Skip. Decorative KPI. Use a number. |
| Baidu Map extension | `extension-src/bmap` in apache/echarts | ships in core tree | Skip. Vendor map SDK. |
| [vue-echarts](https://github.com/ecomfe/vue-echarts) | Vue component | listed by Apache | Not React. |

v5 upgrade notes say GL, wordcloud, and liquidfill need matching versions for ECharts 5. Wordcloud and liquidfill still declare ECharts 5 peers in 2026. ([v5 upgrade](https://echarts.apache.org/handbook/en/basics/release-note/v5-upgrade-guide/))

There is no widely used React kit that turns ECharts into `<Bar data x y>` with real adoption. Higher-level Bar/Line/Pie props are something we write (thin `option` builders), not something we install.

Funnel and sankey are core series. Heatmap and boxplot too. Calendar heatmap is a `calendar` coordinate + heatmap series. No extra package.

## Dashboard kits that embed ECharts

None of these are extractable chart libraries for an MDX + DuckDB panel.

**Ant Design Pro.** Official chart docs use `@ant-design/charts` (React G2Plot), not ECharts. People bolt `echarts-for-react` on themselves. Wrong engine if we wanted their kit; we do not. ([Pro graph docs](https://v5-pro.ant.design/docs/graph/), [Ant Design Charts](https://ant-design-charts.antgroup.com/en))

**TDesign / Arco / Tiny.** TDesign React is a UI kit (buttons, layout, dark theme). It does not ship an official ECharts chart package. ([tdesign-react](https://github.com/Tencent/tdesign-react))

**DataEase.** Vue 3 + Element. Official stack names AntV (G2Plot / L7 / S2), not ECharts. Not React. ([dataease README](https://github.com/dataease/dataease))

**GoView / DataV-style large screens.** GoView is Vue 3 + Naive UI + ECharts 5. Charts, decorations, and flip counters live in that app. Not a React library. ([GoView](https://gitee.com/hy1125/go-view))

**Apache Superset.** ECharts is the main viz engine. Plugins live in-tree at `superset-frontend/plugins/plugin-chart-echarts`. The npm package `@superset-ui/plugin-chart-echarts@0.20.3` still exists, but peers are `@superset-ui/core`, `@superset-ui/chart-controls`, `@apache-superset/core`, and React 18. You register plugins and render `<SuperChart chartType formData queriesData>`. The older `apache-superset/superset-ui` repo is archived (2021-12-10). This is app-internal. Do not extract it. ([plugin package.json](https://raw.githubusercontent.com/apache/superset/master/superset-frontend/plugins/plugin-chart-echarts/package.json), [index.ts](https://github.com/apache/superset/blob/master/superset-frontend/plugins/plugin-chart-echarts/src/index.ts), [npm 0.20.3](https://www.npmjs.com/package/@superset-ui/plugin-chart-echarts), [archived monorepo](https://github.com/apache-superset/superset-ui/tree/master/plugins/plugin-chart-echarts))

Superset's BigNumber plugins live *inside* that same ECharts plugin folder (`BigNumberWithTrendline`, `BigNumberTotal`, `BigNumberPeriodOverPeriod`). They are still SuperChart plugins, not a reusable KPI card. ([BigNumber index](https://raw.githubusercontent.com/apache/superset/master/superset-frontend/plugins/plugin-chart-echarts/src/BigNumber/index.ts))

**Evidence.** Charts are ECharts. UI chrome is not. Official component list: ECharts for charts, Leaflet for maps, Shadcn for UI. `custom_echart` takes a SQL table name (`data="demo.daily_orders"`) and a raw option body. It injects the query result as the dataset. You write `series: [{ type: 'bar', encode: { x: 'category', y: 'total_sales' } }]`. Empty `dataset: [{}]` plus a `transform` is supported. `renderer` is `canvas` or `svg`. That is the pattern to copy, not the product. Big Value / Value / Data Table are separate components. Sparkline on Big Value later used ECharts internally ([PR 1639](https://github.com/evidence-dev/evidence/pull/1639)); the number itself is HTML. ([custom echart](https://docs.evidence.dev/components/charts/custom-echarts), [all components](https://docs.evidence.dev/components/all-components/), [Evidence charts](https://docs.evidence.dev/components/charts))

## Not ECharts

Name collisions only. Do not pick these when the panel decision is Apache ECharts.

- **Recharts** — React + D3 SVG components. [recharts.github.io](https://recharts.github.io/)
- **Nivo** — React + D3, declarative chart components. [nivo.rocks](https://nivo.rocks/)
- **Visx** — Airbnb low-level React + D3 primitives, not a chart catalog. [airbnb.io/visx](https://airbnb.io/visx/)
- **Ant Design Charts / G2 / G2Plot** — AntV, the Pro default. Not ECharts. [ant-design-charts](https://ant-design-charts.antgroup.com/en)
- **VisActor VChart** — ByteDance / VisActor engine. [visactor.io/vchart](https://www.visactor.io/vchart)
- **Observable Plot** — Observable's layered grammar. [observablehq.com/plot](https://observablehq.com/plot/)

## Binding SQL results

Pain is low if we stay on `dataset` + `encode`. Pain is high if we hand-split rows into `xAxis.data` and `series[].data`.

```js
// DuckDB / Quack page query → rows: [{ ts, event, n }, ...]
option = {
  dataset: { source: rows },
  xAxis: { type: 'time' },
  yAxis: {},
  dataZoom: [{ type: 'inside' }, { type: 'slider' }],
  series: [{ type: 'line', encode: { x: 'ts', y: 'n' } }]
}
```

Object rows work. So do 2D arrays with a header. Evidence's `custom_echart` is this plus a `data=` attribute that fills `dataset.source` for you. We should do the same in MDX: a small `<EChart data={query} option={...} />` that merges `dataset.source` and leaves `encode` to the page author. ([dataset](https://echarts.apache.org/handbook/en/concepts/dataset/), [Evidence custom echart](https://docs.evidence.dev/components/charts/custom-echarts))

No wrapper accepts a DuckDB/Arrow table. Conversion is `rows` in JS (or a 2D array). That is one function.

Histograms and percentiles: compute in DuckDB (`histogram`, `quantile_cont`, `approx_quantile`). Do not bring `echarts-stat` unless we want a client-side regression line on an already-small scatter.

**Bundle.** Full `import * as echarts from 'echarts'` is large. Official guidance is `echarts/core` + register only line/bar/heatmap/boxplot/funnel/sankey + `GridComponent` + `DatasetComponent` + `TransformComponent` + `DataZoomComponent` + `TooltipComponent` + `AriaComponent` + one renderer. `react-use-echarts` documents ~370 KB gzip for the *full* ECharts 6.1 preset. A local panel can afford that; still register a subset. ([import](https://echarts.apache.org/handbook/en/basics/import/), [react-use-echarts README](https://github.com/chensid/react-use-echarts/blob/main/README.md))

**Dark theme.** Built-in `'dark'` at `init`, or ECharts 6 `setTheme`. Extra themes from the theme builder need `registerTheme`. Wrappers pass `theme` through to `init`. ([style](https://echarts.apache.org/handbook/en/concepts/style/), [v6 features](https://echarts.apache.org/handbook/en/basics/release-note/v6-feature/))

**Print / PNG.** `getEchartsInstance().getDataURL({ type: 'png' })`. For print, SVG renderer is sharper. ([data transition](https://echarts.apache.org/handbook/en/how-to/animation/transition/), [canvas vs SVG](https://echarts.apache.org/handbook/en/best-practices/canvas-vs-svg/))

**A11y.** Import `AriaComponent`, set `aria.show: true`, give charts a `title.text` so the generated label is useful. Wrappers do not add extra ARIA. ([aria](https://echarts.apache.org/handbook/en/best-practices/aria/))

**SSR.** Official SSR is Node `renderToSVGString`, not React 18/19 streaming. `echarts-for-react` is a client component (needs a DOM). `react-use-echarts` says CSR only. For a local panel that is fine.

## Recommendation

1. **Wrapper:** `echarts-for-react@3.0.6` + `echarts@6`. Import `echarts-for-react/esm/core` and a tree-shaken `echarts/core` build. Memoize `option`. If CJS / Strict Mode issues waste a week, replace the wrapper with a local hook; do not switch the product to `react-use-echarts` on 194 weekly downloads.
2. **Extensions:** none for v1. Funnel/sankey/heatmap later are core series. Geo only if we register our own GeoJSON/SVG. `echarts-stat` only if we want client regression; histograms stay SQL.
3. **Chrome:** write our own KPI (`<value>`) and table. Copy Evidence's `data=` + `encode` pattern. Do not vendor Evidence, Superset plugins, GoView, or Ant Design Pro charts.
4. **MDX:** one component that takes SQL rows and a partial `option`. The page owns `encode`. The component owns `dataset.source`, resize, theme, and `aria.show`.
