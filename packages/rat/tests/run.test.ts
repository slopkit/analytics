import { describe, expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { cleanEnv } from "./clean-env.ts";

const cli = join(import.meta.dir, "../src/cli.ts");

async function waitForListen(
  stream: ReadableStream<Uint8Array>,
  prefix: string,
): Promise<string> {
  const reader = stream.getReader();
  const dec = new TextDecoder();
  let buf = "";
  while (true) {
    const { done, value } = await reader.read();
    if (done) throw new Error(`missing "${prefix}" in:\n${buf}`);
    buf += dec.decode(value);
    const line = buf.split("\n").find((row) => row.includes(prefix));
    if (line) return line.slice(line.indexOf(prefix) + prefix.length).trim();
  }
}

describe("rat", () => {
  test("starts the collector in the working tree", async () => {
    const dest = mkdtempSync(join(tmpdir(), "rat-col-"));
    const proc = Bun.spawn([process.execPath, cli], {
      cwd: dest,
      env: {
        ...cleanEnv(),
        COLLECTOR_HTTP_PORT: "0",
        COLLECTOR_DUCKDB_PATH: join(dest, "collector.duckdb"),
      },
      stdout: "pipe",
      stderr: "pipe",
    });
    try {
      const url = await waitForListen(proc.stdout, "collector listening on ");
      const res = await fetch(`${url}/health`);
      expect(res.status).toBe(200);
      expect(await res.text()).toBe("ok");
    } finally {
      proc.kill();
      await proc.exited;
    }
  }, 20_000);
});
