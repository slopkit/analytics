import { describe, expect, test } from "bun:test";
import { panelStubHtml } from "../src/stub_html.ts";

const map = {
  imports: {
    react: "./assets/react-aaa.js",
    "panel-ui": "./assets/shell-ggg.js",
  },
  css: ["./assets/shell-ggg.css"],
};

describe("panelStubHtml", () => {
  test("inlines the import map, css, and mount against /pages.js", () => {
    const html = panelStubHtml(map);
    expect(html).toContain('<script type="importmap">');
    expect(html).toContain('"/panel-ui/assets/shell-ggg.js"');
    expect(html).toContain('href="/panel-ui/assets/shell-ggg.css"');
    expect(html).toContain('import { mount } from "panel-ui"');
    expect(html).toContain('from "/pages.js"');
    expect(html).toContain('mount(document.getElementById("root")');
    expect(html).not.toContain("/src/ui/main.tsx");
    expect(html).not.toContain("crossorigin");
  });
});
