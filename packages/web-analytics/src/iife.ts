import { captureScriptOrigin, init } from "./index.ts";

captureScriptOrigin((document.currentScript as HTMLScriptElement | null)?.src);
(globalThis as { slopkit?: { init: typeof init } }).slopkit = { init };
