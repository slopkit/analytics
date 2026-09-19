const SYSTEM = new Set(["/", "/events", "/metrics", "/infer", "/cache"]);

export function isSpaPath(pathname: string): boolean {
  if (SYSTEM.has(pathname)) return true;
  return pathname === "/p" || pathname.startsWith("/p/");
}
