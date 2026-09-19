import { SINGLE_ITEM_MAX_BYTES } from "@slopkit/analytics";

export type DomPathStep = {
  tag: string;
  id: string | null;
  class: string[];
  index: number;
};

function childIndex(element: Element): number {
  const parent = element.parentElement;
  if (!parent) return 0;
  return Array.from(parent.children).indexOf(element);
}

export function buildDomPath(element: Element): DomPathStep[] {
  const path: DomPathStep[] = [];
  let current: Element | null = element;
  while (current && path.length < 32) {
    path.unshift({
      tag: current.tagName.toLowerCase(),
      id: current.id || null,
      class: Array.from(current.classList),
      index: childIndex(current),
    });
    current = current.parentElement;
  }
  return path;
}

const encoder = new TextEncoder();

export function jsonByteLength(value: unknown): number {
  return encoder.encode(JSON.stringify(value)).length;
}

type ClickProperties = {
  class: string;
  text: string;
  href: string;
  domPath: DomPathStep[];
};

type ClickEvent = {
  properties: ClickProperties;
};

function capClassTokens(tokens: string[]): string[] {
  return tokens
    .slice(0, 8)
    .map((token) => Array.from(token).slice(0, 64).join(""));
}

function capClassName(className: string): string {
  return capClassTokens(className.split(/\s+/).filter(Boolean)).join(" ");
}

function shortenField(
  body: ClickEvent,
  field: "text" | "href",
): void {
  if (jsonByteLength(body) <= SINGLE_ITEM_MAX_BYTES) return;
  const characters = Array.from(body.properties[field]);
  let low = 0;
  let high = characters.length;
  while (low < high) {
    const length = Math.ceil((low + high) / 2);
    body.properties[field] = characters.slice(0, length).join("");
    if (jsonByteLength(body) <= SINGLE_ITEM_MAX_BYTES) low = length;
    else high = length - 1;
  }
  body.properties[field] = characters.slice(0, low).join("");
}

export function fitClickEvent<T extends ClickEvent>(body: T): T | null {
  const properties = body.properties;
  properties.class = capClassName(properties.class);
  for (const step of properties.domPath) {
    step.class = capClassTokens(step.class);
  }
  if (jsonByteLength(body) <= SINGLE_ITEM_MAX_BYTES) return body;

  for (let index = 0; index < properties.domPath.length - 1; index += 1) {
    properties.domPath[index]!.class = [];
    if (jsonByteLength(body) <= SINGLE_ITEM_MAX_BYTES) return body;
  }

  while (
    properties.domPath.length > 1 &&
    jsonByteLength(body) > SINGLE_ITEM_MAX_BYTES
  ) {
    properties.domPath.shift();
  }
  if (jsonByteLength(body) <= SINGLE_ITEM_MAX_BYTES) return body;

  shortenField(body, "text");
  shortenField(body, "href");
  return jsonByteLength(body) <= SINGLE_ITEM_MAX_BYTES ? body : null;
}
