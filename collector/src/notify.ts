import type { FetchLike } from "./fetch_like.ts";

/** How long one panel notify may take before it is abandoned. */
export const NOTIFY_TIMEOUT_MS = 2_000;

const failing = new Set<string>();

/**
 * Tell the panels of `instance` (and the root panel) that new rows landed.
 *
 * Best effort, and it never rejects: the rows are stored already, and the
 * panel catches up on its next reconcile pass anyway. Before, a panel that
 * was down or stuck failed the ingest with a 503, and every SDK resent its
 * batch to a collector that had already stored it. A failing panel is logged
 * once, and again when it recovers.
 */
export async function notifyInstancePanels(
  urls: Map<string, string>,
  instance: string,
  fetchImpl: FetchLike = fetch,
  opts: {
    timeoutMs?: number;
    log?: (message: string) => void;
    internalToken?: string;
  } = {},
): Promise<void> {
  const timeoutMs = opts.timeoutMs ?? NOTIFY_TIMEOUT_MS;
  const log = opts.log ?? ((m: string) => console.error(m));
  const headers = opts.internalToken
    ? { "X-Internal-Token": opts.internalToken }
    : undefined;
  const targets = new Set<string>();
  const a = urls.get(instance);
  const b = urls.get("root");
  if (a) targets.add(a);
  if (b) targets.add(b);
  await Promise.all(
    [...targets].map(async (url) => {
      try {
        const res = await fetchImpl(url, {
          method: "POST",
          headers,
          signal: AbortSignal.timeout(timeoutMs),
        });
        if (failing.delete(url)) log(`panel notify: ${url} answers again`);
        await res.body?.cancel();
      } catch (err) {
        if (failing.has(url)) return;
        failing.add(url);
        const message = err instanceof Error ? err.message : String(err);
        log(`panel notify: ${url} failed, rows are stored anyway: ${message}`);
      }
    }),
  );
}
