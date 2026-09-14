export async function notifyPanel(
  url: string,
  fetchImpl: typeof fetch = fetch,
): Promise<void> {
  if (!url) return;
  await fetchImpl(url, { method: "POST" });
}
