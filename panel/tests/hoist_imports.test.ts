import { describe, expect, test } from "bun:test";
import { hoistImports, shouldHoistModule } from "../src/hoist_imports";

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

  test("does not treat comment text as an import clause", () => {
    const code = [
      "/**",
      "* char in import URLs so we have to replace them during",
      "* import analysis. The id will be decoded back before entering the plugins pipeline.",
      "*/",
      "const VALID_ID_PREFIX = `/@id/`;",
      "/**",
      "* import specifiers by the importAnalysis plugin.",
      "*/",
      "function wrapId() {}",
    ].join("\n");
    expect(hoistImports(code)).toBe(code);
  });

  test("hoists only virtual page modules", () => {
    expect(shouldHoistModule("virtual:page/events.mdx")).toBe(true);
    expect(shouldHoistModule("/@id/virtual:page/events.mdx")).toBe(true);
    expect(shouldHoistModule("/@vite/client")).toBe(false);
    expect(shouldHoistModule("/src/ui/App.tsx")).toBe(false);
  });
});
