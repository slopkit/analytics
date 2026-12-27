import { expect, test } from "bun:test";
import { parseFrontmatter } from "../src/frontmatter.ts";

test("reads title and strips the fence", () => {
  const parsed = parseFrontmatter("---\ntitle: KPIs\n---\n\n# Body\n");
  expect(parsed.title).toBe("KPIs");
  expect(parsed.body).toBe("# Body\n");
});

test("returns the source when there is no fence", () => {
  expect(parseFrontmatter("# Body\n")).toEqual({ title: undefined, body: "# Body\n" });
});

test("ignores keys other than title", () => {
  const parsed = parseFrontmatter("---\ntitle: Home\nlayout: wide\n---\nHi\n");
  expect(parsed.title).toBe("Home");
  expect(parsed.body).toBe("Hi\n");
});
