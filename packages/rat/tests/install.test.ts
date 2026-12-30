import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const root = join(import.meta.dir, "../../..");

describe("install.sh", () => {
  test("installs the rat binary, not bun", () => {
    const sh = readFileSync(join(root, "install.sh"), "utf8");
    expect(sh).toContain("rat-linux-x64");
    expect(sh).toContain("rat-linux-arm64");
    expect(sh).toContain("rat-darwin-arm64");
    expect(sh).toContain("rat-darwin-x64");
    expect(sh).toContain("packages/generic/rat/");
    expect(sh).toContain("https://gawk.slopkit.dev/install.sh");
    expect(sh).not.toContain("bun run");
    expect(sh).not.toContain("bun install");
  });
});
