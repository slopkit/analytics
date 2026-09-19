export function authorizationHeader(writeKey?: string): Record<string, string> {
  if (!writeKey) return {};
  return { authorization: `Basic ${btoa(`${writeKey}:`)}` };
}
