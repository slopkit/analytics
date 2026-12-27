import { MDXProvider } from "@mdx-js/react";
import { useContext, useEffect, useState, type ComponentType, type ReactNode } from "react";
import { resolvePageSrc } from "../../page_map.ts";
import { IncludeDepth } from "../nav.ts";
import { usePages } from "../page_loaders.ts";
import { ErrorBoundary } from "./ErrorBoundary.tsx";

export function Page(props: { src: string; components?: Record<string, ComponentType> }) {
  const depth = useContext(IncludeDepth);
  const { pages } = usePages();
  const route = resolvePageSrc(props.src);
  const [Inner, setInner] = useState<ComponentType | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (depth > 0) {
      setError("Page include is one level");
      setInner(null);
      return;
    }
    const load = pages[route];
    if (!load) {
      setError(`missing page ${props.src}`);
      setInner(null);
      return;
    }
    setError(null);
    void load()
      .then((mod) => setInner(() => mod.default))
      .catch((err: Error) => setError(err.message));
  }, [depth, props.src, route]);

  if (error) return <p className="err">{error}</p>;
  if (!Inner) return <p className="mute">Loading…</p>;
  const tree: ReactNode = props.components ? (
    <MDXProvider components={props.components}>
      <Inner />
    </MDXProvider>
  ) : (
    <Inner />
  );
  return (
    <IncludeDepth.Provider value={depth + 1}>
      <ErrorBoundary name="Page include">{tree}</ErrorBoundary>
    </IncludeDepth.Provider>
  );
}
