export function newMessageId(): string {
  return crypto.randomUUID();
}

export function spanMessageId(traceId: string, spanId: string): string {
  return `${traceId}\u001f${spanId}`;
}
