export async function notifyInstancePanels(
  urls: Map<string, string>,
  instance: string,
  fetchImpl: typeof fetch = fetch,
): Promise<void> {
  const targets = new Set<string>();
  const a = urls.get(instance);
  const b = urls.get("root");
  if (a) targets.add(a);
  if (b) targets.add(b);
  for (const url of targets) {
    await fetchImpl(url, { method: "POST" });
  }
}
