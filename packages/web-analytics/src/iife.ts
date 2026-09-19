import { captureScriptOrigin, init } from "./index";

captureScriptOrigin((document.currentScript as HTMLScriptElement | null)?.src);
(globalThis as { slopkit?: { init: typeof init } }).slopkit = { init };
