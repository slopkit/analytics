import { createContext, useContext, type ComponentType } from "react";
import type { PageManifest } from "../page_map.ts";

export type PageModule = { default: ComponentType };
export type PageLoaders = Record<string, () => Promise<PageModule>>;
export type PanelPages = { pages: PageLoaders; manifest: PageManifest };

const empty: PanelPages = {
  pages: {},
  manifest: { hasRoot: false, pages: {}, reports: [] },
};

export const Pages = createContext<PanelPages>(empty);

export function usePages(): PanelPages {
  return useContext(Pages);
}
