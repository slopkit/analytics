import { captureScriptOrigin, init } from "./index";

captureScriptOrigin(document.currentScript?.getAttribute("src"));
(globalThis as { slopkit?: { init: typeof init } }).slopkit = { init };
