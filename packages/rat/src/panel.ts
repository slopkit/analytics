import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { panelEnv } from "./env.ts";

type Env = Record<string, string | undefined>;

export type PanelIo = {
  cwd: string;
  env: Env;
  stderr: { write(s: string): void };
  /** Called once gawk answers. */
  onServing?: () => void;
};

const CONFIG_FILES = ["config.yaml", "providers.yaml"];
const INSTALL = "curl -fsSL https://rat.slopkit.dev/install.sh | bash";

/**
 * The gawk binary install.sh puts next to rat. It is never looked up on PATH,
 * where `gawk` is usually GNU awk.
 */
export function gawkPath(env: Env): string {
  return env.RAT_GAWK || join(dirname(process.execPath), "gawk");
}

function missingGawk(path: string): string {
  if (process.platform !== "linux" || process.arch !== "x64") {
    return (
      "the panel is gawk, which runs on Linux x86-64 only. " +
      "The collector works here; run the panel on a Linux machine that reaches it."
    );
  }
  return `gawk is missing (looked for ${path}). Install rat again: ${INSTALL}`;
}

/** The collectors a panel repo reads. gawk reports a config it cannot use. */
export function collectorUrls(configText: string): string[] {
  let config: unknown;
  try {
    config = Bun.YAML.parse(configText);
  } catch {
    return [];
  }
  const providers = (config as { providers?: unknown } | null)?.providers;
  if (!Array.isArray(providers)) return [];
  return providers
    .filter((provider) => provider?.type === "analytics")
    .map((provider) => provider.providerUri)
    .filter((url) => typeof url === "string");
}

/** The collector says `starting` instead of `ok` while it opens its database. */
async function answers(url: string): Promise<boolean> {
  try {
    const res = await fetch(`${url.replace(/\/+$/, "")}/health`, {
      signal: AbortSignal.timeout(2_000),
    });
    return res.ok && (await res.text()) === "ok";
  } catch {
    return false;
  }
}

async function waitFor(url: string, waiting: () => void, stop = () => false): Promise<void> {
  for (let tries = 0; !stop() && !(await answers(url)); tries++) {
    if (tries === 0) waiting();
    await Bun.sleep(500);
  }
}

/** Start gawk in a panel repo and return its exit code. */
export async function runPanel(io: PanelIo): Promise<number> {
  const fail = (message: string) => {
    io.stderr.write(`rat panel: ${message}\n`);
    return 1;
  };
  const gawk = gawkPath(io.env);
  if (!existsSync(gawk)) return fail(missingGawk(gawk));
  const file = CONFIG_FILES.map((name) => join(io.cwd, name)).find((path) => existsSync(path));
  if (!file) {
    return fail(
      `no config.yaml in ${io.cwd}. \`rat init\` in a new directory makes a panel repo; ` +
        "a repo from an older rat needs its config.yaml, pages/ and queries/.",
    );
  }

  // gawk looks for its providers for a minute when it starts and never again.
  for (const url of collectorUrls(readFileSync(file, "utf8"))) {
    await waitFor(url, () => {
      io.stderr.write(
        `rat panel: waiting for the collector at ${url}; start it with \`rat\` in another terminal\n`,
      );
    });
  }

  const env = panelEnv(io.env);
  const proc = Bun.spawn([gawk], {
    cwd: io.cwd,
    env,
    stdin: "inherit",
    stdout: "inherit",
    stderr: "inherit",
  });
  const stop = () => proc.kill();
  process.once("SIGTERM", stop);
  process.once("SIGINT", stop);
  void waitFor(
    `http://${env.GAWK_HTTP_HOST}:${env.GAWK_HTTP_PORT}`,
    () => {},
    () => proc.exitCode !== null || proc.signalCode !== null,
  ).then(() => {
    if (proc.exitCode === null && proc.signalCode === null) io.onServing?.();
  });
  return proc.exited;
}
