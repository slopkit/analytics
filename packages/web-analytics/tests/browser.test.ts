import { describe, expect, test } from "bun:test";
import { browserSignals } from "../src/browser.ts";
import { installDom } from "./dom.ts";

function withNavigator(extra: Record<string, unknown>, media?: (q: string) => { matches: boolean }) {
  const dom = installDom();
  Object.assign(globalThis.navigator, extra);
  if (media) (globalThis.window as unknown as { matchMedia: typeof media }).matchMedia = media;
  return dom;
}

describe("browserSignals", () => {
  test("reports nothing extra for a browser without hints", () => {
    const dom = withNavigator({});
    expect(browserSignals()).toEqual({});
    dom.uninstall();
  });

  test("names the real brand and drops GREASE and generic Chromium", () => {
    const dom = withNavigator({
      userAgentData: {
        brands: [
          { brand: "Not)A;Brand", version: "8" },
          { brand: "Chromium", version: "138" },
          { brand: "Microsoft Edge", version: "138" },
        ],
        mobile: false,
        platform: "Windows",
      },
    });
    expect(browserSignals()).toEqual({
      brands: ["Microsoft Edge/138"],
      mobile: false,
      platform: "Windows",
    });
    dom.uninstall();
  });

  test("flags Brave, touch, automation and installed apps", () => {
    const dom = withNavigator(
      { brave: { isBrave: () => Promise.resolve(true) }, maxTouchPoints: 5, webdriver: true },
      (q) => ({ matches: q.includes("standalone") || q.includes("dark") }),
    );
    expect(browserSignals()).toEqual({
      brave: true,
      touch: 5,
      webdriver: true,
      standalone: true,
      dark: true,
    });
    dom.uninstall();
  });

  test("a throwing navigator still returns what it can", () => {
    const dom = withNavigator({});
    Object.defineProperty(globalThis.navigator, "userAgentData", {
      get() {
        throw new Error("blocked");
      },
      configurable: true,
    });
    expect(browserSignals()).toEqual({});
    dom.uninstall();
  });
});
