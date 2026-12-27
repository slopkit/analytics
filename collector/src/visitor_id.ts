import { createHmac, randomBytes } from "node:crypto";
import { readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import type { ClientInfo } from "./client_info.ts";
import { stampContext } from "./client_info.ts";

const SALT_BYTES = 32;

/** How often to check for a new day, so a quiet collector drops its salt too. */
export const SALT_CHECK_MS = 60_000;

export function defaultSaltPath(duckdbPath: string): string | undefined {
  return duckdbPath === ":memory:" ? undefined : `${duckdbPath}.salt`;
}

/**
 * The salt of a collector whose COLLECTOR_SALT_PATH keeps it away from the
 * database, for example off a volume that is backed up. A file left at the
 * default path from before that setting is deleted.
 */
export function openSalt(cfg: { duckdbPath: string; saltPath: string | undefined }): DailySalt {
  const beside = defaultSaltPath(cfg.duckdbPath);
  if (beside && beside !== cfg.saltPath) rmSync(beside, { force: true });
  return new DailySalt(cfg.saltPath);
}

/**
 * The secret behind the daily visitor ids: random, replaced when the UTC day
 * changes, and never written to DuckDB, which panels and the relay read. With
 * a day's salt, trying every IPv4 address turns an id back into an address;
 * without it nobody can, so the old salt is deleted and not archived.
 *
 * A path keeps the salt across restarts. Without one a restart starts a new
 * salt, and everyone seen earlier that day counts again.
 */
export class DailySalt {
  readonly #path: string | undefined;
  readonly #clock: () => Date;
  #day = "";
  #salt: Buffer = Buffer.alloc(0);

  constructor(path?: string, clock: () => Date = () => new Date()) {
    this.#path = path;
    this.#clock = clock;
    this.#load();
    this.current();
  }

  /** Today's salt. Replaces the previous one when the day has changed. */
  current(): Buffer {
    const day = this.#clock().toISOString().slice(0, 10);
    if (day !== this.#day) {
      this.#day = day;
      this.#salt = randomBytes(SALT_BYTES);
      this.#save();
    }
    return this.#salt;
  }

  /** Drops the old salt soon after midnight UTC even when nothing arrives. */
  startRotation(intervalMs = SALT_CHECK_MS): () => void {
    const timer = setInterval(() => this.current(), intervalMs);
    timer.unref?.();
    return () => clearInterval(timer);
  }

  #load() {
    if (!this.#path) return;
    try {
      const stored = JSON.parse(readFileSync(this.#path, "utf8"));
      const salt = Buffer.from(String(stored.salt), "hex");
      if (salt.length !== SALT_BYTES) return;
      this.#day = String(stored.day);
      this.#salt = salt;
    } catch {
      // Missing or unreadable: current() makes a new one.
    }
  }

  #save() {
    if (!this.#path) return;
    const next = `${this.#path}.next`;
    try {
      // `mode` applies only to a file the write creates.
      rmSync(next, { force: true });
      writeFileSync(next, JSON.stringify({ day: this.#day, salt: this.#salt.toString("hex") }), {
        mode: 0o600,
      });
      renameSync(next, this.#path);
    } catch (err) {
      console.error(`collector: cannot replace the visitor salt in ${this.#path}`, err);
      // Ids stay right in memory, but yesterday's salt must not outlive its day.
      try {
        rmSync(this.#path, { force: true });
      } catch {
        // Reported above.
      }
    }
  }
}

/** The same visitor, instance and day give the same id. Nothing else does. */
export function visitorId(
  salt: Buffer,
  visitor: { instance: string; ip: string; userAgent: string },
): string {
  return createHmac("sha256", salt)
    .update(JSON.stringify([visitor.instance, visitor.ip, visitor.userAgent]))
    .digest("hex")
    .slice(0, 32);
}

type Bag = Record<string, unknown>;

function asBag(value: unknown): Bag {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Bag) : {};
}

/** Whether the web SDK sent this event context or metric attributes without cookies. */
export function isCookieless(bag: unknown): boolean {
  return asBag(bag).cookieless === true;
}

// Only a page-load id is replaced. An id that is already a daily one came
// through another collector, which saw the visitor's address; this one sees
// only that collector's.
function hasPageId(bag: unknown): boolean {
  return isCookieless(bag) && asBag(bag).anonymousIdScope === "page";
}

/**
 * Stamps the address and country, and gives a cookieless event the visitor's
 * daily id in place of the id of its page load.
 */
export function stampEvent<T extends { anonymous_id: string | null; context: unknown }>(
  row: T,
  client: ClientInfo,
  dailyId: () => string | undefined,
): T {
  const context = stampContext(row.context, client);
  const id = hasPageId(context) ? dailyId() : undefined;
  if (!id) return { ...row, context };
  return { ...row, anonymous_id: id, context: { ...context, anonymousIdScope: "day" } };
}

/** The same for a metric, which carries the id in its attributes. */
export function stampMetric<T extends { attributes: unknown }>(
  row: T,
  dailyId: () => string | undefined,
): T {
  const id = hasPageId(row.attributes) ? dailyId() : undefined;
  if (!id) return row;
  return {
    ...row,
    attributes: { ...asBag(row.attributes), anonymousId: id, anonymousIdScope: "day" },
  };
}
