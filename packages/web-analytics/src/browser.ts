/**
 * Signals only the browser can report: the UA string is parsed on the panel
 * side, so the SDK stays small and sends what parsing cannot recover.
 *
 * - `brands`: User-Agent Client Hints brands with the GREASE entry and the
 *   generic "Chromium" entry removed, so Edge, Opera, Brave and Samsung
 *   Internet are named instead of reported as Chrome. Chromium browsers only.
 * - `mobile`, `platform`: Client Hints, which stay accurate when the UA string
 *   is frozen or reduced.
 * - `brave`: present only in Brave, which otherwise looks like Chrome.
 * - `touch`: max touch points. iPadOS sends a Mac UA, so a Mac with touch is an iPad.
 * - `webdriver`: set by automation (Playwright, Selenium, headless Chrome).
 * - `standalone`: running as an installed app rather than in a browser tab.
 * - `dark`: whether the visitor asked for a dark colour scheme.
 *
 * Nothing here is fingerprinting-grade: every value is low-entropy.
 */
export type BrowserSignals = {
  brands?: string[];
  mobile?: boolean;
  platform?: string;
  brave?: true;
  touch?: number;
  webdriver?: true;
  standalone?: true;
  dark?: boolean;
};

type Brand = { brand: string; version: string };
type NavigatorWithHints = Navigator & {
  userAgentData?: { brands?: Brand[]; mobile?: boolean; platform?: string };
  brave?: unknown;
  standalone?: boolean;
};

export function browserSignals(): BrowserSignals {
  if (typeof navigator === "undefined") return {};
  const n = navigator as NavigatorWithHints;
  const out: BrowserSignals = {};
  try {
    const hints = n.userAgentData;
    const brands = (hints?.brands ?? [])
      .filter((b) => b.brand !== "Chromium" && !/not.?a.?brand/i.test(b.brand))
      .map((b) => `${b.brand}/${b.version}`);
    if (brands.length > 0) out.brands = brands;
    if (hints?.mobile !== undefined) out.mobile = hints.mobile;
    if (hints?.platform) out.platform = hints.platform;
    if (n.brave) out.brave = true;
    if (n.maxTouchPoints) out.touch = n.maxTouchPoints;
    if (n.webdriver) out.webdriver = true;
    const media = typeof window === "undefined" ? undefined : window.matchMedia?.bind(window);
    if (n.standalone || media?.("(display-mode: standalone)").matches) out.standalone = true;
    if (media) out.dark = media("(prefers-color-scheme: dark)").matches;
  } catch {
    // Hints are best effort: a blocked or odd browser still reports its UA.
  }
  return out;
}
