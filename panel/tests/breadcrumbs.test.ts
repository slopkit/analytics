import { expect, test } from "bun:test";
import { breadcrumbs } from "../src/breadcrumbs.ts";

const titles: Record<string, string> = {
  "/": "SlopKit",
  "/events": "Events",
  "/p/kpis": "KPIs",
};

test("home is a single crumb named from root frontmatter", () => {
  expect(breadcrumbs("/", titles)).toEqual([{ href: "/", label: "SlopKit" }]);
  expect(breadcrumbs("/", {})).toEqual([{ href: "/", label: "Home" }]);
});

test("system pages sit under the home crumb", () => {
  expect(breadcrumbs("/events", titles)).toEqual([
    { href: "/", label: "SlopKit" },
    { href: "/events", label: "Events" },
  ]);
});

test("reports sit under the home crumb / Reports", () => {
  expect(breadcrumbs("/p", titles)).toEqual([
    { href: "/", label: "SlopKit" },
    { href: "/p", label: "Reports" },
  ]);
  expect(breadcrumbs("/p/kpis", titles)).toEqual([
    { href: "/", label: "SlopKit" },
    { href: "/p", label: "Reports" },
    { href: "/p/kpis", label: "KPIs" },
  ]);
  expect(breadcrumbs("/p/lalala/report", titles)).toEqual([
    { href: "/", label: "SlopKit" },
    { href: "/p", label: "Reports" },
    { href: "/p/lalala", label: "lalala" },
    { href: "/p/lalala/report", label: "report" },
  ]);
});
