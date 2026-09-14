const ENCODE: Array<[string, string]> = [
  ["%", "%25"],
  ["/", "%2F"],
  ["\\", "%5C"],
  [":", "%3A"],
  ["*", "%2A"],
  ["?", "%3F"],
  ['"', "%22"],
  ["<", "%3C"],
  [">", "%3E"],
  ["|", "%7C"],
  ["\0", "%00"],
];

export function encodeCatalogStem(name: string): string {
  let out = name;
  for (const [ch, repl] of ENCODE) out = out.split(ch).join(repl);
  if (out.endsWith(" ")) out = `${out.slice(0, -1)}%20`;
  if (out.endsWith(".")) out = `${out.slice(0, -1)}%2E`;
  return out;
}

export function decodeCatalogStem(stem: string): string {
  let out = stem;
  for (const [ch, repl] of [...ENCODE].reverse()) out = out.split(repl).join(ch);
  return out;
}

export function viewName(kind: "event" | "metric", name: string): string {
  const prefix = kind === "event" ? "ev_" : "m_";
  return prefix + name.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "");
}
