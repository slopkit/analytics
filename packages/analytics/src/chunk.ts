const encoder = new TextEncoder();

export function jsonByteLength(value: unknown): number {
  return encoder.encode(JSON.stringify(value)).length;
}

export function packChunks<T>(
  items: T[],
  maxBytes: number,
  envelope: (batch: T[]) => unknown,
): T[][] {
  const chunks: T[][] = [];
  let current: T[] = [];
  for (const item of items) {
    const next = [...current, item];
    if (jsonByteLength(envelope(next)) <= maxBytes) {
      current = next;
      continue;
    }
    if (current.length > 0) chunks.push(current);
    current = [item];
  }
  if (current.length > 0) chunks.push(current);
  return chunks;
}
