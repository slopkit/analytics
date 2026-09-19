let scriptOrigin: string | undefined;

export function captureScriptOrigin(src?: string | null): void {
  if (!src) return;
  const base = typeof location === "undefined" ? undefined : location.href;
  scriptOrigin = new URL(src, base).origin;
}

export function resetScriptOrigin(): void {
  scriptOrigin = undefined;
}

export function resolveHost(explicit?: string): string {
  if (explicit) return explicit.replace(/\/+$/, "");
  if (scriptOrigin) return scriptOrigin;
  throw new Error("host required");
}
