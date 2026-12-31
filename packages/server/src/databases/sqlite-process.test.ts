import { Database } from "bun:sqlite";
import { afterEach, beforeEach, expect, test } from "bun:test";
import { existsSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createTemporaryDirectory } from "../test-repository.ts";
import { type QueryAnswer, respond } from "./sqlite-process.ts";
import type { DatabaseObject, DatabaseSchema } from "./types.ts";

let directory: string;
let file: string;

beforeEach(() => {
  directory = createTemporaryDirectory();
  file = join(directory, "a b#1%20ü?.db");
  writeFileSync(file, "");
});

afterEach(() => rmSync(directory, { recursive: true }));

/** Runs statements with another connection, as a program would. */
function prepare(sql: string) {
  const db = new Database(file);
  db.run(sql);
  db.close();
}

function query(text: string) {
  const response = respond({ kind: "query", file, query: text });
  if ("error" in response) throw new Error(response.error);
  return response.answer as QueryAnswer;
}

function readSchema() {
  const response = respond({ kind: "schema", file });
  if ("error" in response) throw new Error(response.error);
  return response.answer as DatabaseSchema;
}

/** The names in a group, with what else there is to know about them. */
function listGroup(name: string) {
  const group = readSchema().objects.find((object) => object.name === name);
  return group?.children?.map(({ name, detail }) => (detail ? `${name}: ${detail}` : name));
}

test("the schema has the tables, views, indexes and triggers, but not what SQLite keeps for itself", () => {
  prepare(`
    CREATE TABLE users (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT UNIQUE, "a b", twice AS (id * 2));
    CREATE TABLE Members (a INT, b INT, PRIMARY KEY (a, b)) WITHOUT ROWID;
    CREATE VIEW names AS SELECT name FROM users;
    CREATE INDEX by_name ON users (name);
    CREATE TRIGGER clean AFTER DELETE ON users BEGIN DELETE FROM Members; END;
    INSERT INTO users (name) VALUES ('a');
    ANALYZE;
  `);
  const { objects } = readSchema();
  expect(objects.map(({ type, name }) => [type, name])).toEqual([
    ["group", "Tables"],
    ["group", "Views"],
    ["group", "Indexes"],
    ["group", "Triggers"],
  ]);
  expect(objects[0]?.children).toEqual([
    {
      type: "table",
      name: "Members",
      children: [
        { type: "column", name: "a", detail: "INT", isKey: true },
        { type: "column", name: "b", detail: "INT", isKey: true },
      ],
    },
    {
      type: "table",
      name: "users",
      children: [
        { type: "column", name: "id", detail: "INTEGER", isKey: true },
        { type: "column", name: "name", detail: "TEXT" },
        { type: "column", name: "a b" },
        { type: "column", name: "twice" },
      ] satisfies DatabaseObject[],
    },
  ]);
  expect(objects[1]?.children?.[0]).toEqual({
    type: "view",
    name: "names",
    children: [{ type: "column", name: "name", detail: "TEXT" }],
  });
  expect(listGroup("Indexes")).toEqual(["by_name: users"]);
  expect(listGroup("Triggers")).toEqual(["clean: users"]);
});

test("the schema of an empty database has no groups, but what a query can use", () => {
  const { objects, functions, settings } = readSchema();
  expect(objects).toEqual([]);
  expect(functions).toEqual(expect.arrayContaining(["count", "json_extract"]));
  expect(functions).not.toContain("->");
  expect(settings).toContain("foreign_keys");
});

test("a virtual table shows without the tables that have its data, and a broken view without columns", () => {
  prepare(`
    CREATE VIRTUAL TABLE notes USING fts5 (body);
    CREATE TABLE gone (a);
    CREATE VIEW broken AS SELECT a FROM gone;
    DROP TABLE gone;
  `);
  expect(listGroup("Tables")).toEqual(["notes"]);
  const { objects } = readSchema();
  expect(objects[0]?.children?.[0]?.children).toEqual([{ type: "column", name: "body" }]);
  expect(objects[1]?.children).toEqual([{ type: "view", name: "broken", children: [] }]);
});

test("a query returns its rows, with every column also if two have the same name", () => {
  const { results, error, duration, isSchemaChanged } = query("SELECT 1 AS a, 'x' AS a, NULL AS b");
  expect(results).toEqual([{ columns: ["a", "a", "b"], rows: [[1, "x", null]], hasMore: false }]);
  expect(error).toBeUndefined();
  expect(duration).toBeGreaterThanOrEqual(0);
  expect(isSchemaChanged).toBe(false);
});

test("columns also show without any rows", () => {
  prepare("CREATE TABLE t (a, b)");
  expect(query("SELECT * FROM t").results).toEqual([{ columns: ["a", "b"], rows: [], hasMore: false }]);
});

test.each([
  ["9007199254740991", 9007199254740991],
  ["9223372036854775807", { number: "9223372036854775807" }],
  ["1.0", { number: "1.0" }],
  ["-1.5", -1.5],
  ["1e300", 1e300],
  ["9e999", { number: "Infinity" }],
  ["x'00ff'", { binary: "00ff", size: 2 }],
  ["zeroblob(100)", { binary: "00".repeat(32), size: 100 }],
  ["''", ""],
  ["printf('%.*c', 10001, 'x')", `${"x".repeat(10_000)}…`],
])("the value %s comes as it is", (sql, cell) => {
  expect(query(`SELECT ${sql}`).results).toMatchObject([{ rows: [[cell]] }]);
});

test("every statement has a result of its own, and only those that change rows say how many", () => {
  const { results, isSchemaChanged } = query(`
    CREATE TABLE t (a);
    INSERT INTO t VALUES (1), (2), (3); -- three; of them
    WITH big AS (SELECT 2 AS a) DELETE FROM t WHERE a > (SELECT a FROM big);
    UPDATE t SET a = 5 WHERE a > 100;
    PRAGMA user_version = 7;
    INSERT INTO t VALUES (4) RETURNING a;
    SELECT count(*) AS n FROM t;
  `);
  expect(results).toEqual([
    {},
    { changes: 3 },
    { changes: 1 },
    { changes: 0 },
    {},
    { columns: ["a"], rows: [[4]], hasMore: false },
    { columns: ["n"], rows: [[3]], hasMore: false },
  ]);
  expect(isSchemaChanged).toBe(true);
});

test("a statement returns at most 1000 rows, and still makes all of its changes", () => {
  const numbers = "WITH RECURSIVE n (i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n)";
  const [result] = query(`${numbers} SELECT i FROM n`).results;
  if (!result || !("rows" in result)) throw new Error("there are no rows");
  expect(result.rows).toHaveLength(1000);
  expect(result.hasMore).toBe(true);
  expect(query(`${numbers} SELECT i FROM n LIMIT 1000`).results).toMatchObject([{ hasMore: false }]);

  prepare("CREATE TABLE t (a)");
  const insert = `INSERT INTO t ${numbers} SELECT i FROM n LIMIT 1500 RETURNING a`;
  expect(query(insert).results).toMatchObject([{ hasMore: true }]);
  expect(query("SELECT count(*) FROM t").results).toMatchObject([{ rows: [[1500]] }]);
});

test("large rows end a result earlier", () => {
  const [result] = query(
    "WITH RECURSIVE n (i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n) SELECT printf('%.*c', 100000, 'x'), printf('%.*c', 100000, 'y') FROM n",
  ).results;
  if (!result || !("rows" in result)) throw new Error("there are no rows");
  expect(result.hasMore).toBe(true);
  expect(result.rows.length).toBeLessThan(600);
});

test("a statement that fails keeps the results of those before it, and those after it do not run", () => {
  const { results, error } = query("SELECT 1 AS a; SELECT * FROM nope; CREATE TABLE t (a)");
  expect(results).toEqual([{ columns: ["a"], rows: [[1]], hasMore: false }]);
  expect(error).toBe("no such table: nope");
  expect(readSchema().objects).toEqual([]);
});

test("a transaction that nothing commits is rolled back, and says so", () => {
  prepare("CREATE TABLE t (a)");
  expect(query("BEGIN; INSERT INTO t VALUES (1)")).toMatchObject({
    results: [{}, { changes: 1 }],
    error: "The transaction was rolled back, as nothing commits it",
  });
  expect(query("BEGIN; INSERT INTO t VALUES (2); nope").error).toBe('near "nope": syntax error');
  expect(query("BEGIN; INSERT INTO t VALUES (3); COMMIT").error).toBeUndefined();
  expect(query("SELECT a FROM t").results).toMatchObject([{ rows: [[3]] }]);
});

test("a trigger can be made", () => {
  prepare("CREATE TABLE t (a)");
  const trigger =
    "CREATE TRIGGER twice AFTER INSERT ON t WHEN new.a < 5 BEGIN INSERT INTO t VALUES (9); END;";
  expect(query(`${trigger} INSERT INTO t VALUES (1); SELECT a FROM t`)).toMatchObject({
    results: [{}, { changes: 1 }, { rows: [[1], [9]] }],
  });
  expect(listGroup("Triggers")).toEqual(["twice: t"]);
});

test("a file that is gone is not made again, and one that is not a database is left alone", () => {
  rmSync(file);
  expect(respond({ kind: "query", file, query: "CREATE TABLE t (a)" })).toEqual({
    error: "unable to open database file",
  });
  expect(existsSync(file)).toBe(false);
  writeFileSync(file, "this is a text, and long enough to have the header of a database in it".repeat(10));
  expect(respond({ kind: "schema", file })).toEqual({ error: "file is not a database" });
});
