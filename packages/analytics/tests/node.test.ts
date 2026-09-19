import { afterAll, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const pkg = join(import.meta.dir, "..");

describe("node package", () => {
  const leftovers: string[] = [];

  afterAll(async () => {
    await Promise.all(leftovers.map((path) => rm(path, { recursive: true, force: true })));
  });

  test(
    "npm pack is importable from node",
    async () => {
      const build = spawnSync("bun", ["run", "build"], {
        cwd: pkg,
        encoding: "utf8",
      });
      expect(build.status, build.stdout + build.stderr).toBe(0);

      const pack = spawnSync("npm", ["pack", "--json", "--ignore-scripts"], {
        cwd: pkg,
        encoding: "utf8",
      });
      expect(pack.status, pack.stdout + pack.stderr).toBe(0);
      const filename = (JSON.parse(pack.stdout) as { filename: string }[])[0]?.filename;
      expect(filename).toBeTruthy();
      const tgz = join(pkg, filename!);
      leftovers.push(tgz);

      const dir = await mkdtemp(join(tmpdir(), "pa-sdk-node-"));
      leftovers.push(dir);
      const init = spawnSync("npm", ["init", "-y"], { cwd: dir, encoding: "utf8" });
      expect(init.status, init.stderr).toBe(0);
      const install = spawnSync("npm", ["install", tgz], {
        cwd: dir,
        encoding: "utf8",
      });
      expect(install.status, install.stdout + install.stderr).toBe(0);

      const node = spawnSync(
        "node",
        [
          "--input-type=module",
          "-e",
          `
          import { createAnalytics, LOCAL_COLLECTOR } from "@slopkit/analytics";
          if (LOCAL_COLLECTOR !== "http://127.0.0.1:7410") process.exit(2);
          let posted = 0;
          const analytics = createAnalytics({
            host: "http://collector.test",
            flushIntervalMs: 0,
            fetchImpl: async () => {
              posted += 1;
              return new Response(JSON.stringify({ success: true }), { status: 200 });
            },
          });
          analytics.events.track({ event: "Signed Up", userId: "u1" });
          await analytics.flush();
          analytics.close();
          if (posted !== 1) process.exit(3);
        `,
        ],
        { cwd: dir, encoding: "utf8" },
      );
      expect(node.status, node.stdout + node.stderr).toBe(0);
    },
    60_000,
  );
});
