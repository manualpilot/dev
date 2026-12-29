import { expect, test } from "bun:test";
import { readName, splitStatements, tokenizeSql } from "./sql-tokens.ts";

/** The texts of the statements, from the first to the last of their tokens. */
function split(sql: string) {
  return splitStatements(sql).map((tokens) => sql.slice(tokens[0]?.start, tokens.at(-1)?.end));
}

test("a text has words, names, strings, numbers, symbols and comments", () => {
  const sql = `SELECT "a ""b""", [c d], \`e\`, x'0F', 'it''s', 1.5e3, größe -- end; 'x\n/* ; */ FROM t;`;
  expect(tokenizeSql(sql).map(({ type, text }) => [type, text])).toEqual([
    ["word", "SELECT"],
    ["quoted", '"a ""b"""'],
    ["symbol", ","],
    ["quoted", "[c d]"],
    ["symbol", ","],
    ["quoted", "`e`"],
    ["symbol", ","],
    ["string", "x'0F'"],
    ["symbol", ","],
    ["string", "'it''s'"],
    ["symbol", ","],
    ["number", "1.5e3"],
    ["symbol", ","],
    ["word", "größe"],
    ["comment", "-- end; 'x"],
    ["comment", "/* ; */"],
    ["word", "FROM"],
    ["word", "t"],
    ["symbol", ";"],
  ]);
});

test.each([
  ["'open; and on", "string"],
  ['"open; and on', "quoted"],
  ["[open; and on", "quoted"],
  ["/* open; and on", "comment"],
])("what is not closed goes on until the end: %s", (sql, type) => {
  expect(tokenizeSql(sql)).toEqual([{ type: type as never, text: sql, start: 0, end: sql.length }]);
});

test.each([
  ["plain", "plain"],
  ['"a ""b"""', 'a "b"'],
  ["[a b]", "a b"],
  ["`a``b`", "a`b"],
  ['"not closed', "not closed"],
  ['"', ""],
])("%s stands for the name %s", (text, name) => {
  const [token] = tokenizeSql(text);
  expect(token && readName(token)).toBe(name);
});

test("statements end with a semicolon, but not one in quotes or a comment", () => {
  expect(split("")).toEqual([]);
  expect(split(" ;; -- nothing\n;")).toEqual([]);
  expect(split("SELECT 1")).toEqual(["SELECT 1"]);
  expect(split("SELECT ';' ; ; SELECT \";\" -- ;\n; /* ; */ SELECT 3 /* x */")).toEqual([
    "SELECT ';'",
    'SELECT ";"',
    "SELECT 3",
  ]);
  expect(split("BEGIN; SELECT 1; END; SELECT 2")).toEqual(["BEGIN", "SELECT 1", "END", "SELECT 2"]);
});

test.each(["CREATE TRIGGER", "create temp trigger", "EXPLAIN QUERY PLAN CREATE TEMPORARY TRIGGER"])(
  "the statements in a trigger are a part of it: %s",
  (start) => {
    const trigger = `${start} a AFTER INSERT ON b BEGIN
      UPDATE b SET c = CASE WHEN 1 THEN 2 END;
      DELETE FROM b;
    END`;
    expect(split(`SELECT 1; ${trigger}; SELECT 2;`)).toEqual(["SELECT 1", trigger, "SELECT 2"]);
  },
);
