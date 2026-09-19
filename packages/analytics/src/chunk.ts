export function packChunks<T>(
  items: T[],
  maxBytes: number,
  envelope: (batch: T[]) => unknown,
): T[][] {
  const chunks: T[][] = [];
  let current: T[] = [];
  for (const item of items) {
    const next = [...current, item];
    if (JSON.stringify(envelope(next)).length <= maxBytes) {
      current = next;
      continue;
    }
    if (current.length > 0) chunks.push(current);
    current = [item];
  }
  if (current.length > 0) chunks.push(current);
  return chunks;
}
