import { expect, test } from "bun:test";
import type { DatabaseObject, DatabaseSchema } from "@manualpilot/mp-dev-server/databases";
import { suggest } from "./completions.ts";
import { DIALECTS } from "./dialects.ts";

const toColumns = (...names: string[]) =>
  names.map((name): DatabaseObject => ({ type: "column", name, detail: "TEXT" }));

const SCHEMA: DatabaseSchema = {
  objects: [
    {
      type: "group",
      name: "Tables",
      children: [
        { type: "table", name: "users", children: toColumns("id", "name", "Full Name", "order") },
        { type: "table", name: "posts", children: toColumns("id", "title") },
      ],
    },
    {
      type: "group",
      name: "Views",
      children: [{ type: "view", name: "recent", children: toColumns("title") }],
    },
    { type: "group", name: "Indexes", children: [{ type: "index", name: "by_name", detail: "users" }] },
  ],
  functions: ["count", "lower"],
  settings: ["foreign_keys"],
};

const TABLES = ["users", "posts", "recent", "sqlite_schema"];

/** The suggestions for the place of the | in a text, by what they are. */
function at(text: string) {
  const offset = text.indexOf("|");
  const { items, start, end, isExpected } = suggest(text.replace("|", ""), offset, SCHEMA, DIALECTS.sqlite);
  const labels = (...types: string[]) =>
    items.filter(({ type }) => types.includes(type)).map(({ label }) => label);
  return {
    items,
    isExpected,
    replaced: text.replace("|", "").slice(start, end),
    labels: items.map(({ label }) => label),
    tables: labels("table", "view"),
    columns: labels("column"),
    functions: labels("function"),
    keywords: labels("keyword"),
  };
}

test.each([
  "SELECT * FROM |",
  "SELECT * FROM us|",
  "SELECT id FROM users, |",
  "SELECT * FROM users u JOIN |",
  "INSERT INTO |",
  "UPDATE |",
  "DELETE FROM | WHERE id = 1",
  "DROP TABLE IF EXISTS |",
  "SELECT * FROM users WHERE id IN (SELECT id FROM |)",
  "SELECT * FROM main.|",
  "CREATE INDEX a ON |",
  "SELECT 1; SELECT * FROM |; SELECT 2",
])("only tables and views come next: %s", (text) => {
  const { labels, isExpected } = at(text);
  expect(labels).toEqual(TABLES);
  expect(isExpected).toBe(true);
});

test("the columns of a table come after its name or its alias, also if it is only named later", () => {
  const users = ["id", "name", "Full Name", "order"];
  for (const text of [
    "SELECT users.| FROM users",
    "SELECT u.na| FROM users AS u",
    "SELECT U.| FROM posts p, main.users u",
    "SELECT * FROM posts JOIN users u ON u.|",
    "UPDATE users SET name = users.|",
    "SELECT users.|",
    'SELECT "u".| FROM users "u"',
    "CREATE TRIGGER t AFTER INSERT ON users BEGIN SELECT new.|",
    "INSERT INTO users VALUES (1) ON CONFLICT DO UPDATE SET name = excluded.|",
  ]) {
    expect(at(text).labels).toEqual(users);
  }
  expect(at("SELECT nope.| FROM users").labels).toEqual([]);
});

test("a value can be a column of the tables that the statement is about, a function or a keyword", () => {
  for (const text of [
    "SELECT | FROM users",
    "SELECT id, | FROM users",
    "SELECT * FROM users WHERE |",
    "SELECT * FROM users WHERE id = |",
    "SELECT count(| FROM users",
    "SELECT * FROM users ORDER BY |",
    "INSERT INTO users (|",
    "UPDATE users SET |",
    "SELECT id * | FROM users",
  ]) {
    const { columns, tables, functions, keywords, isExpected } = at(text);
    expect(columns).toEqual(["id", "name", "Full Name", "order"]);
    expect(tables).toEqual(["users"]);
    expect(functions).toEqual(["count", "lower"]);
    expect(keywords).toContain("CASE");
    expect(isExpected).toBe(false);
  }
});

test("without a table yet, the columns of all tables can come next, and tell which one they are of", () => {
  const { items, columns } = at("SELECT |");
  expect(columns).toEqual(["id", "name", "Full Name", "order", "title"]);
  expect(items.find(({ label }) => label === "title")).toMatchObject({ detail: "posts" });
});

test("a column that more than one table has comes with the name of the table", () => {
  const { items, columns } = at("SELECT | FROM users u JOIN posts ON u.id = posts.id");
  expect(columns).toEqual(["u.id", "posts.id", "name", "Full Name", "order", "title"]);
  expect(items[0]).toMatchObject({ insert: "u.id", detail: "users" });
});

test.each([
  "|",
  "SELECT 1; |",
  "SELECT * |",
  "SELECT id |",
  "SELECT u.* |",
  "SELECT * FROM users |",
  "SELECT * FROM users wh|",
  "SELECT count(*) |",
  "SELECT * FROM users WHERE name = 'a' |",
  "SELECT * FROM users WHERE name IS NULL |",
])("only a keyword can come next: %s", (text) => {
  const { labels, keywords } = at(text);
  expect(labels).toEqual(keywords);
  expect(keywords).toEqual(expect.arrayContaining(["FROM", "WHERE", "ORDER BY"]));
});

test.each([
  "SELECT 'na|",
  "SELECT 'na|'",
  "SELECT 1 -- na|",
  "SELECT /* na| */ 1",
  "SELECT 12|",
  "SELECT id AS |",
  "SELECT * FROM users AS u|",
  "CREATE TABLE |",
])("nothing comes next: %s", (text) => {
  expect(at(text).labels).toEqual([]);
});

test("keywords are written like those that are there already, or else like what is typed", () => {
  expect(at("sel|").keywords).toContain("select");
  expect(at("Sel|").keywords).toContain("select");
  expect(at("SEL|").keywords).toContain("SELECT");
  expect(at("|").keywords).toContain("SELECT");
  expect(at("SELECT * fr|").keywords).toContain("FROM");
  expect(at("select * |").keywords).toContain("from");
});

test("a name is quoted if it has to be, or if it is typed in quotes", () => {
  const insertOf = (text: string, name: string) => {
    const { items, replaced } = at(text);
    return [replaced, items.find(({ label }) => label === name)?.insert];
  };
  expect(insertOf("SELECT fu| FROM users", "Full Name")).toEqual(["fu", '"Full Name"']);
  expect(insertOf("SELECT or| FROM users", "order")).toEqual(["or", '"order"']);
  expect(insertOf("SELECT na| FROM users", "name")).toEqual(["na", undefined]);
  expect(insertOf('SELECT "na|" FROM users', "name")).toEqual(['"na"', '"name"']);
  expect(insertOf('SELECT * FROM "|', "posts")).toEqual(['"', '"posts"']);
  expect(at('SELECT "|" FROM users').keywords).toEqual([]);
});

test("a table that the statement makes is one like the others, with the columns that it names", () => {
  const text = "WITH RECURSIVE a (one, two) AS (SELECT 1, 2), b AS NOT MATERIALIZED (SELECT 3) SELECT";
  expect(at(`${text} * FROM |`).labels).toEqual(["a", "b", ...TABLES]);
  expect(at(`${text} | FROM a`).columns).toEqual(["one", "two"]);
  expect(at(`${text} x.| FROM a x, b`).labels).toEqual(["one", "two"]);
  expect(at(`${text} b.| FROM a, b`).labels).toEqual([]);
});

test("what a statement drops or changes is of the kind that it names", () => {
  expect(at("DROP INDEX |").labels).toEqual(["by_name"]);
  expect(at("DROP VIEW IF EXISTS |").labels).toEqual(["recent"]);
  expect(at("DROP TRIGGER |").labels).toEqual([]);
  expect(at("PRAGMA |")).toMatchObject({ labels: ["foreign_keys"], isExpected: true });
});

test("a type can come next in a new table and a cast", () => {
  expect(at("CREATE TABLE a (id |").labels).toEqual(expect.arrayContaining(["INTEGER", "PRIMARY KEY"]));
  expect(at("SELECT CAST(id AS |").labels).toContain("REAL");
  expect(at("SELECT CAST(id AS |").keywords).toEqual([]);
});

test("without a schema, there is still the language", () => {
  const { items } = suggest("SELECT ", 7, undefined, DIALECTS.sqlite);
  const others = items.filter(({ type }) => type !== "keyword");
  expect(others.map(({ label }) => label)).toEqual(["sqlite_schema"]);
  expect(items.map(({ label }) => label)).toContain("DISTINCT");
});
