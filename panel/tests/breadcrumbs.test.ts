import { expect, test } from "bun:test";
import { breadcrumbs } from "../src/breadcrumbs";

const titles: Record<string, string> = {
  "/events": "Events",
  "/p/kpis": "KPIs",
};

test("home is a single crumb", () => {
  expect(breadcrumbs("/", titles)).toEqual([{ href: "/", label: "Home" }]);
});

test("system pages sit under Home", () => {
  expect(breadcrumbs("/events", titles)).toEqual([
    { href: "/", label: "Home" },
    { href: "/events", label: "Events" },
  ]);
});

test("reports sit under Home / Reports", () => {
  expect(breadcrumbs("/p", titles)).toEqual([
    { href: "/", label: "Home" },
    { href: "/p", label: "Reports" },
  ]);
  expect(breadcrumbs("/p/kpis", titles)).toEqual([
    { href: "/", label: "Home" },
    { href: "/p", label: "Reports" },
    { href: "/p/kpis", label: "KPIs" },
  ]);
  expect(breadcrumbs("/p/lalala/report", titles)).toEqual([
    { href: "/", label: "Home" },
    { href: "/p", label: "Reports" },
    { href: "/p/lalala", label: "lalala" },
    { href: "/p/lalala/report", label: "report" },
  ]);
});
