import { describe, expect, test } from "bun:test";
import { allowQuackSql } from "../src/instance.ts";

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
  test("allows only read statements", () => {
    for (const sql of [
      "SELECT * FROM events",
      "FROM events",
      "WITH x AS (SELECT 1) SELECT * FROM x",
      "VALUES (1)",
      "DESCRIBE events",
      "SUMMARIZE events",
      "EXPLAIN SELECT * FROM events",
    ]) {
      expect(allowQuackSql(sql, "roast", known), sql).toBe(true);
    }
    expect(allowQuackSql("SHOW TABLES", "roast", known)).toBe(false);
  });
  test("rejects session changes and multiple statements", () => {
    expect(allowQuackSql("USE main; SELECT * FROM events", "roast", known)).toBe(false);
    expect(allowQuackSql("SET search_path = 'main'", "roast", known)).toBe(false);
    expect(allowQuackSql("RESET search_path", "roast", known)).toBe(false);
    expect(allowQuackSql("SELECT * FROM events; SELECT 1", "roast", known)).toBe(false);
  });
  test("rejects writes and file-reading table functions", () => {
    expect(
      allowQuackSql("WITH x AS (SELECT 1) INSERT INTO events SELECT * FROM x", "roast", known),
    ).toBe(false);
    expect(allowQuackSql("EXPORT DATABASE '/tmp/x'", "roast", known)).toBe(false);
    expect(allowQuackSql("IMPORT DATABASE '/tmp/x'", "roast", known)).toBe(false);
    expect(allowQuackSql("SELECT * FROM read_blob('/data/collector.duckdb')", "roast", known)).toBe(
      false,
    );
    expect(allowQuackSql("SELECT * FROM read_csv_auto('/tmp/x.csv')", "roast", known)).toBe(false);
    expect(allowQuackSql("SELECT * FROM read_parquet('/tmp/x.parquet')", "root", known)).toBe(false);
  });
});
