import { describe, expect, test } from "bun:test";
import { allowQuackSql } from "../src/instance";

const known = ["roast", "hurl", "root"];

describe("allowQuackSql", () => {
  test("roast may select roast.events and unqualified events", () => {
    expect(allowQuackSql("SELECT * FROM events", "roast", known)).toBe(true);
    expect(allowQuackSql("SELECT * FROM roast.events", "roast", known)).toBe(true);
  });
  test("roast may not read main, root, or hurl", () => {
    expect(allowQuackSql("SELECT * FROM main.events", "roast", known)).toBe(false);
    expect(allowQuackSql("SELECT * FROM root.events", "roast", known)).toBe(false);
    expect(allowQuackSql("SELECT * FROM hurl.events", "roast", known)).toBe(false);
    expect(allowQuackSql("SELECT * FROM /* main.events */ events", "roast", known)).toBe(true);
    expect(allowQuackSql("SELECT * FROM main.events -- x", "roast", known)).toBe(false);
  });
  test("blocks comments, case variants, and quoted foreign schemas", () => {
    expect(allowQuackSql("/* leading comment */ SELECT * FROM main.events", "roast", known)).toBe(
      false,
    );
    expect(allowQuackSql("SELECT * FROM MAIN.events", "roast", known)).toBe(false);
    expect(allowQuackSql('SELECT * FROM "main"."events"', "roast", known)).toBe(false);
    expect(allowQuackSql('SELECT * FROM "HURL".events', "roast", known)).toBe(false);
  });
  test("root may read main and every instance", () => {
    expect(allowQuackSql("SELECT * FROM main.events", "root", known)).toBe(true);
    expect(allowQuackSql("SELECT * FROM hurl.events", "root", known)).toBe(true);
  });
  test("rejects DML even when it starts with WITH", () => {
    expect(
      allowQuackSql("WITH x AS (SELECT 1) INSERT INTO events SELECT * FROM x", "roast", known),
    ).toBe(false);
  });
});
