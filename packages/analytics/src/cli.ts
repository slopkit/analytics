/**
 * Anonymous command telemetry for command-line tools (Node and Bun only).
 *
 * Mirrors `slopkit_analytics::cli` in the Rust crate: one
 * `cli.command.completed` event per command with the product, the command
 * path (never its arguments), exit code, duration, tool version, OS and
 * architecture, plus `<product>.cli.command_count` and
 * `<product>.cli.duration_ms` metric points.
 *
 * Users opt out with `DO_NOT_TRACK=1`, `SLOPKIT_ANALYTICS=off`, or
 * `enabled = false` in `<config dir>/<product>/analytics.toml`.
 */
import { randomUUID } from "node:crypto";
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { arch, homedir, platform } from "node:os";
import { dirname, join } from "node:path";
import { createAnalytics } from "./index";
import type { EventCall, MetricPoint } from "./types";

export const DEFAULT_HOST = "https://analytics.slopkit.dev";
export const COMMAND_EVENT = "cli.command.completed";
export const CATALOG_VERSION = "1.0.0";
/** Total time one command may spend sending its telemetry. */
export const SEND_BUDGET_MS = 1000;
/** Arguments that never record. */
export const SKIPPED = [
  "--help",
  "-h",
  "help",
  "--version",
  "-V",
  "version",
  "completion",
  "completions",
  "analytics",
];

export type CliTelemetryOptions = {
  /** Lowercase product name: names the `product` property, the metric prefix and the directories. */
  product: string;
  version: string;
  writeKey: string;
  /** The command that turns telemetry off, shown in the first-run notice. */
  disableHint?: string;
  configDir?: string;
  dataDir?: string;
  fetchImpl?: typeof fetch;
  /** Where the first-run notice goes. Defaults to stderr. */
  log?: (line: string) => void;
};

function envValue(name: string): string | undefined {
  const value = process.env[name]?.trim();
  return value ? value : undefined;
}

const falsy = (value: string) => ["0", "off", "false", "no"].includes(value.toLowerCase());

/** `DO_NOT_TRACK` set to anything but `0`/`false`, or `SLOPKIT_ANALYTICS=off`. */
export function envOptsOut(): boolean {
  const dnt = envValue("DO_NOT_TRACK");
  const flag = envValue("SLOPKIT_ANALYTICS");
  return (dnt !== undefined && !falsy(dnt)) || (flag !== undefined && falsy(flag));
}

/**
 * True for no arguments, `--help`/`-h` before any `--`, `--version`/`-V`
 * before the first word, or a first word in `SKIPPED`. A later `--version`
 * (`release --version 1.2.3`) is an option value and still records.
 */
export function shouldSkip(args: string[]): boolean {
  if (args.length === 0) return true;
  let seenWord = false;
  for (const arg of args) {
    if (arg === "--") break;
    if (arg === "--help" || arg === "-h") return true;
    if (!seenWord && (arg === "--version" || arg === "-V")) return true;
    if (!seenWord && !arg.startsWith("-")) {
      if (SKIPPED.includes(arg)) return true;
      seenWord = true;
    }
  }
  return false;
}

/** The longest entry of `known` that `args` starts with after leading flags, or `""`. */
export function commandPath(args: string[], known: string[]): string {
  const start = args.findIndex((arg) => !arg.startsWith("-"));
  const words = start === -1 ? [] : args.slice(start);
  let best = "";
  let bestLength = 0;
  for (const path of known) {
    const parts = path.split(" ");
    if (parts.length > bestLength && parts.every((part, index) => words[index] === part)) {
      best = path;
      bestLength = parts.length;
    }
  }
  return best;
}

export function parseEnabled(text: string): boolean | undefined {
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.split("#")[0]!.trim();
    const match = /^enabled\s*=\s*(true|false)$/.exec(line);
    if (match) return match[1] === "true";
  }
  return undefined;
}

function safeVersion(value: string): string {
  return /^[0-9][0-9A-Za-z.+-]{0,63}$/.test(value) ? value : "unknown";
}

function hostOs(): string {
  return platform();
}

function hostArch(): string {
  return arch();
}

function inCi(): boolean {
  const ci = envValue("CI");
  return ci !== undefined && ci !== "0" && ci !== "false";
}

function platformConfigDir(): string {
  if (platform() === "win32") return envValue("APPDATA") ?? homedir();
  return envValue("XDG_CONFIG_HOME") ?? join(homedir(), ".config");
}

function platformDataDir(): string {
  if (platform() === "win32") return envValue("LOCALAPPDATA") ?? homedir();
  return envValue("XDG_DATA_HOME") ?? join(homedir(), ".local", "share");
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function createCliTelemetry(opts: CliTelemetryOptions) {
  const product = opts.product;
  const host = (envValue("SLOPKIT_ANALYTICS_HOST") ?? DEFAULT_HOST).replace(/\/+$/, "");
  const writeKey = envValue("SLOPKIT_ANALYTICS_WRITE_KEY") ?? opts.writeKey;
  const disableHint = opts.disableHint ?? `${product} analytics off`;
  const log = opts.log ?? ((line: string) => process.stderr.write(`${line}\n`));
  const configPath = join(opts.configDir ?? platformConfigDir(), product, "analytics.toml");
  const installIdPath = join(opts.dataDir ?? platformDataDir(), product, "analytics-install-id");

  function configEnabled(): boolean {
    try {
      return parseEnabled(readFileSync(configPath, "utf8")) ?? true;
    } catch {
      return true;
    }
  }

  function enabled(): boolean {
    return !envOptsOut() && configEnabled();
  }

  function setEnabled(value: boolean) {
    mkdirSync(dirname(configPath), { recursive: true });
    writeFileSync(configPath, `enabled = ${value}\n`);
  }

  function noticeLines(): string[] {
    return [
      `${product}: anonymous telemetry is enabled by default.`,
      "Collected: anonymous installation ID; command name; exit code; duration; tool version; OS and architecture; whether it ran in CI.",
      "Never collected: arguments; paths; file contents; environment variables; tokens or secrets; user identity.",
      `Disable with \`${disableHint}\` or DO_NOT_TRACK=1. Aggregates are at ${DEFAULT_HOST}.`,
    ];
  }

  function installId(): string {
    try {
      const existing = readFileSync(installIdPath, "utf8").trim();
      if (UUID.test(existing)) return existing;
    } catch {}
    const value = randomUUID();
    try {
      mkdirSync(dirname(installIdPath), { recursive: true });
      writeFileSync(installIdPath, `${value}\n`, { mode: 0o600 });
      chmodSync(installIdPath, 0o600);
      for (const line of noticeLines()) log(line);
    } catch {}
    return value;
  }

  function build(
    anonymousId: string,
    command: string,
    exitCode: number,
    durationMs: number,
  ): { event: EventCall; points: MetricPoint[] } {
    const duration = Math.max(1, Math.round(durationMs));
    const messageId = randomUUID();
    const attributes: Record<string, unknown> = {
      product,
      command,
      exitCode,
      cliVersion: safeVersion(opts.version),
      os: hostOs(),
      arch: hostArch(),
      ci: inCi(),
    };
    const countMetric = `${product}.cli.command_count`;
    const durationMetric = `${product}.cli.duration_ms`;
    const event: EventCall = {
      anonymousId,
      event: COMMAND_EVENT,
      messageId,
      properties: {
        ...attributes,
        durationMs: duration,
        [countMetric]: 1,
        [durationMetric]: duration,
      },
      context: { catalogVersion: CATALOG_VERSION },
    };
    const points: MetricPoint[] = [
      { name: countMetric, value: 1, unit: "count", attributes, messageId: `${messageId}:${countMetric}` },
      {
        name: durationMetric,
        value: duration,
        unit: "ms",
        attributes,
        messageId: `${messageId}:${durationMetric}`,
      },
    ];
    return { event, points };
  }

  /** Send one `cli.command.completed` within `SEND_BUDGET_MS`. Never throws. */
  async function record(command: string, exitCode: number, durationMs: number): Promise<void> {
    try {
      const { event, points } = build(installId(), command, exitCode, durationMs);
      const baseFetch = opts.fetchImpl ?? fetch;
      const analytics = createAnalytics({
        host,
        writeKey,
        flushIntervalMs: 0,
        fetchImpl: ((input: Parameters<typeof fetch>[0], init?: RequestInit) =>
          baseFetch(input, { ...init, signal: AbortSignal.timeout(SEND_BUDGET_MS) })) as typeof fetch,
      });
      analytics.events.track(event);
      analytics.metrics.recordMany(points);
      let timer: ReturnType<typeof setTimeout> | undefined;
      await Promise.race([
        analytics.flush().catch(() => {}),
        new Promise<void>((resolve) => {
          timer = setTimeout(resolve, SEND_BUDGET_MS);
        }),
      ]);
      if (timer) clearTimeout(timer);
      analytics.close();
    } catch {}
  }

  /**
   * Run one command and record it, unless `args` names a skipped command or
   * telemetry is off. `command` is the sanitized command path. Returns the
   * exit code `run` resolved to; a throw is recorded as exit code 1 and rethrown.
   */
  async function run(
    args: string[],
    command: string,
    fn: () => number | Promise<number>,
  ): Promise<number> {
    if (shouldSkip(args)) return fn();
    const on = enabled();
    const started = performance.now();
    let code = 1;
    try {
      code = await fn();
      return code;
    } finally {
      if (on) await record(command, code, performance.now() - started);
    }
  }

  /** `<product> analytics [on|off]`. Returns the exit code. */
  function command(action: string | undefined, out = (line: string) => console.log(line)): number {
    let value: boolean;
    if (action === undefined) {
      value = enabled();
    } else if (action === "on" || action === "off") {
      value = action === "on";
      try {
        setEnabled(value);
      } catch (err) {
        process.stderr.write(`${product}: cannot write ${configPath}: ${String(err)}\n`);
        return 1;
      }
    } else {
      process.stderr.write(`usage: ${product} analytics [on|off]\n`);
      return 2;
    }
    out(`analytics: ${value ? "on" : "off"}`);
    if (action === undefined && value !== configEnabled()) {
      out("(turned off by DO_NOT_TRACK or SLOPKIT_ANALYTICS)");
    }
    return 0;
  }

  return {
    product,
    configPath,
    installIdPath,
    enabled,
    configEnabled,
    setEnabled,
    noticeLines,
    installId,
    build,
    record,
    run,
    command,
  };
}

export type CliTelemetry = ReturnType<typeof createCliTelemetry>;
