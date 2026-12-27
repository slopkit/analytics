import { expect, test } from "bun:test";
import { nextTheme, themeFromStorage } from "../src/theme.ts";

test("uses a stored light or dark theme", () => {
  expect(themeFromStorage("dark", false)).toBe("dark");
  expect(themeFromStorage("light", true)).toBe("light");
});

test("falls back to the system preference", () => {
  expect(themeFromStorage(null, true)).toBe("dark");
  expect(themeFromStorage("nope", false)).toBe("light");
});

test("toggles light and dark", () => {
  expect(nextTheme("light")).toBe("dark");
  expect(nextTheme("dark")).toBe("light");
});
