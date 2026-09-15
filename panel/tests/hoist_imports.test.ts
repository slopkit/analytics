import { describe, expect, test } from "bun:test";
import { hoistImports } from "../src/hoist_imports";

describe("hoistImports", () => {
  test("moves static imports ahead of const bindings", () => {
    expect(
      hoistImports(
        'const _jsx = runtime["jsx"];import runtime from "/jsx-runtime.js";\nimport {useMDXComponents} from "/mdx.js";\nexport default 1;\n',
      ),
    ).toBe(
      'import runtime from "/jsx-runtime.js";\nimport {useMDXComponents} from "/mdx.js";\nconst _jsx = runtime["jsx"];\nexport default 1;\n',
    );
  });

  test("leaves dynamic import() in place", () => {
    const code = 'export const pages = {\n  "/events": () => import("/@id/virtual:page/events.mdx")\n};\n';
    expect(hoistImports(code)).toBe(code);
  });
});
