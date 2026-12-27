import { describe, expect, test } from "bun:test";
import { buildImportMap, uiFileUrl } from "../src/importmap.ts";

describe("buildImportMap", () => {
  test("maps entry names to relative module URLs and lists css", () => {
    const map = buildImportMap({
      react: "assets/react-aaa.js",
      "jsx-runtime": "assets/jsx-bbb.js",
      "jsx-dev-runtime": "assets/jsxdev-ccc.js",
      "react-dom": "assets/react-dom-ddd.js",
      "react-dom-client": "assets/react-dom-client-eee.js",
      "mdx-react": "assets/mdx-fff.js",
      "panel-ui": "assets/shell-ggg.js",
    }, ["assets/shell-ggg.css"]);
    expect(map.imports).toEqual({
      react: "./assets/react-aaa.js",
      "react/jsx-runtime": "./assets/jsx-bbb.js",
      "react/jsx-dev-runtime": "./assets/jsxdev-ccc.js",
      "react-dom": "./assets/react-dom-ddd.js",
      "react-dom/client": "./assets/react-dom-client-eee.js",
      "@mdx-js/react": "./assets/mdx-fff.js",
      "panel-ui": "./assets/shell-ggg.js",
    });
    expect(map.css).toEqual(["./assets/shell-ggg.css"]);
  });
});

describe("uiFileUrl", () => {
  test("joins an origin with a relative import-map path", () => {
    expect(uiFileUrl("https://example.test/panel-ui/latest", "./assets/shell-ggg.js")).toBe(
      "https://example.test/panel-ui/latest/assets/shell-ggg.js",
    );
  });
});
