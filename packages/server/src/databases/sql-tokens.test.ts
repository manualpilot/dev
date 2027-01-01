import { expect, test } from "bun:test";
import { readName, splitStatements, tokenizeSql } from "./sql-tokens.ts";
import type { DatabaseKind } from "./types.ts";

/** The texts of the statements, from the first to the last of their tokens. */
function split(sql: string, kind: DatabaseKind = "sqlite") {
  return splitStatements(sql, kind).map((tokens) => sql.slice(tokens[0]?.start, tokens.at(-1)?.end));
}

test("a text has words, names, strings, numbers, symbols and comments", () => {
  const sql = `SELECT "a ""b""", [c d], \`e\`, x'0F', 'it''s', 1.5e3, größe -- end; 'x\n/* ; */ FROM t;`;
  expect(tokenizeSql(sql, "sqlite").map(({ type, text }) => [type, text])).toEqual([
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
  expect(tokenizeSql(sql, "sqlite")).toEqual([{ type: type as never, text: sql, start: 0, end: sql.length }]);
});

test.each([
  ["plain", "plain"],
  ['"a ""b"""', 'a "b"'],
  ["[a b]", "a b"],
  ["`a``b`", "a`b"],
  ['"not closed', "not closed"],
  ['"', ""],
])("%s stands for the name %s", (text, name) => {
  const [token] = tokenizeSql(text, "sqlite");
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

test("Postgres has other strings, names and comments than SQLite", () => {
  const sql = String.raw`SELECT "a ""b""", E'it\'s; ''x''', 'c:\', U&'\0061', $$it's; $1$$, $a$ $b$ $$ $a$, a$b$c, d[1], $2::int`;
  expect(tokenizeSql(sql, "postgres").map(({ type, text }) => [type, text])).toEqual([
    ["word", "SELECT"],
    ["quoted", '"a ""b"""'],
    ["symbol", ","],
    ["string", String.raw`E'it\'s; ''x'''`],
    ["symbol", ","],
    ["string", String.raw`'c:\'`],
    ["symbol", ","],
    ["string", String.raw`U&'\0061'`],
    ["symbol", ","],
    ["string", "$$it's; $1$$"],
    ["symbol", ","],
    ["string", "$a$ $b$ $$ $a$"],
    ["symbol", ","],
    ["word", "a$b$c"],
    ["symbol", ","],
    ["word", "d"],
    ["symbol", "["],
    ["number", "1"],
    ["symbol", "]"],
    ["symbol", ","],
    ["symbol", "$"],
    ["number", "2"],
    ["symbol", ":"],
    ["symbol", ":"],
    ["word", "int"],
  ]);
});

test.each([
  ["$$open; and 'on", "string"],
  ["$a$open; $$ and on", "string"],
  ["E'open\\'; and on", "string"],
  ["/* open; /* and */ on", "comment"],
])("what is not closed goes on until the end in Postgres: %s", (sql, type) => {
  expect(tokenizeSql(sql, "postgres")).toEqual([
    { type: type as never, text: sql, start: 0, end: sql.length },
  ]);
});

test("a comment can have others in it in Postgres", () => {
  expect(split("SELECT 1 /* a /* it's; */ b; */; SELECT 2 -- /*\n; SELECT 3", "postgres")).toEqual([
    "SELECT 1",
    "SELECT 2",
    "SELECT 3",
  ]);
});

test.each([
  "CREATE TRIGGER a AFTER INSERT ON b EXECUTE FUNCTION c()",
  "CREATE FUNCTION a() RETURNS int LANGUAGE plpgsql AS $$ BEGIN RETURN 1; END; $$",
  "CREATE OR REPLACE FUNCTION a(i int) RETURNS int BEGIN ATOMIC SELECT CASE i WHEN 1 THEN 2 END; SELECT 3; END",
  "CREATE PROCEDURE a() BEGIN ATOMIC DELETE FROM b; END",
  "CREATE RULE a AS ON DELETE TO b DO INSTEAD (SELECT 1; SELECT 2)",
  "DO $do$ BEGIN PERFORM 1; END $do$",
])("the statements in another one are a part of it in Postgres: %s", (statement) => {
  expect(split(`BEGIN; ${statement}; END; SELECT 2;`, "postgres")).toEqual([
    "BEGIN",
    statement,
    "END",
    "SELECT 2",
  ]);
});

test("MySQL has other strings, names and comments than the others", () => {
  const sql = `SELECT \`a \`\`b\`\`\`, "it's \\"; ""x""", 'it\\'s', N'a', 5--1, @a:=@@global.b # it's
    , 1 -- it's
    /* it's */ /*!40101 + 1 */ FROM a$b`;
  expect(tokenizeSql(sql, "mysql").map(({ type, text }) => [type, text])).toEqual([
    ["word", "SELECT"],
    ["quoted", "`a ``b```"],
    ["symbol", ","],
    ["string", String.raw`"it's \"; ""x"""`],
    ["symbol", ","],
    ["string", String.raw`'it\'s'`],
    ["symbol", ","],
    ["string", "N'a'"],
    ["symbol", ","],
    ["number", "5"],
    ["symbol", "-"],
    ["symbol", "-"],
    ["number", "1"],
    ["symbol", ","],
    ["variable", "@a"],
    ["symbol", ":"],
    ["symbol", "="],
    ["variable", "@@global.b"],
    ["comment", "# it's"],
    ["symbol", ","],
    ["number", "1"],
    ["comment", "-- it's"],
    ["comment", "/* it's */"],
    ["symbol", "/*!40101"],
    ["symbol", "+"],
    ["number", "1"],
    ["symbol", "*/"],
    ["word", "FROM"],
    ["word", "a$b"],
  ]);
});

test.each([
  ["'open\\'; and on", "string"],
  ["'open; and on\\", "string"],
  ['"open; and on', "string"],
  ["`open; and on", "quoted"],
  ["/* open; and on", "comment"],
])("what is not closed goes on until the end in MySQL: %s", (sql, type) => {
  expect(tokenizeSql(sql, "mysql")).toEqual([{ type: type as never, text: sql, start: 0, end: sql.length }]);
});

test.each([
  "CREATE TRIGGER a AFTER INSERT ON b FOR EACH ROW DELETE FROM c",
  "CREATE DEFINER=root@localhost PROCEDURE a() BEGIN SELECT 1; SELECT 2; END",
  "CREATE OR REPLACE FUNCTION a() RETURNS int BEGIN IF 1 THEN SET @a = 1; END IF; RETURN CASE 1 WHEN 1 THEN 2 END; END",
  "CREATE PROCEDURE a() b: BEGIN BEGIN CASE 1 WHEN 1 THEN SELECT 1; END CASE; END; LOOP LEAVE b; END LOOP; END b",
  "ALTER EVENT a DO BEGIN SELECT 1; END",
  "BEGIN NOT ATOMIC SELECT 1; SELECT 2; END",
  "CREATE TABLE event (begin datetime, a int)",
  "/*!50003 CREATE TRIGGER a BEFORE INSERT ON b FOR EACH ROW BEGIN SET @a = 1; END */",
])("the statements in another one are a part of it in MySQL: %s", (statement) => {
  expect(split(`BEGIN; ${statement}; COMMIT; SELECT 2;`, "mysql")).toEqual([
    "BEGIN",
    statement,
    "COMMIT",
    "SELECT 2",
  ]);
});

test("in MySQL, a line can say what ends a statement", () => {
  const sql = `SELECT 1;
DELIMITER $$
CREATE PROCEDURE a() IF 1 THEN SELECT '$$'; END IF$$
  SELECT 2; SELECT 3; $$ SELECT 4
  delimiter //  the rest does not matter
SELECT 5//
DELIMITER ;
SELECT 6; SELECT delimiter FROM a`;
  expect(split(sql, "mysql")).toEqual([
    "SELECT 1",
    "CREATE PROCEDURE a() IF 1 THEN SELECT '$$'; END IF",
    "SELECT 2; SELECT 3;",
    "SELECT 4",
    "SELECT 5",
    "SELECT 6",
    "SELECT delimiter FROM a",
  ]);
  expect(split("DELIMITER", "mysql")).toEqual(["DELIMITER"]);
});
