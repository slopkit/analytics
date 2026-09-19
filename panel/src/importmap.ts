export type UiImportMap = {
  imports: Record<string, string>;
  css: string[];
};

const ENTRY_SPEC: Record<string, string> = {
  react: "react",
  "jsx-runtime": "react/jsx-runtime",
  "jsx-dev-runtime": "react/jsx-dev-runtime",
  "react-dom": "react-dom",
  "react-dom-client": "react-dom/client",
  "mdx-react": "@mdx-js/react",
  "panel-ui": "panel-ui",
};

function relUrl(file: string): string {
  return `./${file.replace(/^\.\//, "")}`;
}

export function buildImportMap(entries: Record<string, string>, css: string[] = []): UiImportMap {
  const imports: Record<string, string> = {};
  for (const [name, file] of Object.entries(entries)) {
    const spec = ENTRY_SPEC[name];
    if (spec) imports[spec] = relUrl(file);
  }
  return { imports, css: css.map(relUrl) };
}

export function uiFileUrl(origin: string, rel: string): string {
  return `${origin.replace(/\/$/, "")}/${rel.replace(/^\.\//, "")}`;
}

export function cssHref(rel: string): string {
  return `/panel-ui/${rel.replace(/^\.\//, "")}`;
}
