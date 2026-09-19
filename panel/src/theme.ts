export type Theme = "light" | "dark";

export function themeFromStorage(stored: string | null, preferDark: boolean): Theme {
  if (stored === "light" || stored === "dark") return stored;
  return preferDark ? "dark" : "light";
}

export function nextTheme(theme: Theme): Theme {
  return theme === "light" ? "dark" : "light";
}

export function applyTheme(theme: Theme, root: HTMLElement = document.documentElement) {
  root.dataset.theme = theme;
  root.style.colorScheme = theme;
}
