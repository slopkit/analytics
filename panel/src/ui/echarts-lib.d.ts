// echarts ships no declarations for these deep imports; index.d.ts types the
// same installers, but importing it would pull every chart into the bundle.
declare module "echarts/lib/*" {
  import type { use } from "echarts/core";
  export const install: Extract<Parameters<typeof use>[0], (...args: never[]) => unknown>;
}
