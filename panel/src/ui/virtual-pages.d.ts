declare module "virtual:pages" {
  import type { ComponentType } from "react";
  import type { PageManifest } from "../page_map";
  export const pages: Record<string, () => Promise<{ default: ComponentType }>>;
  export const manifest: PageManifest;
}
