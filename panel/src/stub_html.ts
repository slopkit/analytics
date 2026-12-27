import { cssHref, type UiImportMap } from "./importmap.ts";

function moduleHref(rel: string): string {
  return `/panel-ui/${rel.replace(/^\.\//, "")}`;
}

export function panelStubHtml(map: UiImportMap): string {
  const imports = Object.fromEntries(
    Object.entries(map.imports).map(([spec, rel]) => [spec, moduleHref(rel)]),
  );
  const links = map.css.map((href) => `    <link rel="stylesheet" href="${cssHref(href)}" />`).join("\n");
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>Panel</title>
    <script type="importmap">${JSON.stringify({ imports })}</script>
${links}
  </head>
  <body>
    <div id="root"></div>
    <script type="module">
      import { mount } from "panel-ui";
      import { pages, manifest } from "/pages.js";
      mount(document.getElementById("root"), { pages, manifest });
    </script>
  </body>
</html>
`;
}
