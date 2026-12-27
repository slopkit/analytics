import { nextTheme, type Theme } from "../../theme.ts";

export function ThemeSwitch({ theme, onChange }: { theme: Theme; onChange: (theme: Theme) => void }) {
  const next = nextTheme(theme);
  return (
    <button
      type="button"
      className="theme-switch"
      aria-label={`Use ${next} theme`}
      aria-pressed={theme === "dark"}
      onClick={() => onChange(next)}
    >
      {next === "dark" ? "Dark" : "Light"}
    </button>
  );
}
