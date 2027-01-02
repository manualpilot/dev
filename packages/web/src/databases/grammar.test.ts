import { beforeAll, expect, test } from "bun:test";
import { type Highlighter, initShiki } from "modern-monaco/shiki";
import darkPlus from "tm-themes/themes/dark-plus.json";
import { DIALECTS, type Dialect } from "./dialects.ts";
import { createGrammar } from "./grammar.ts";
import { REDIS_GRAMMAR } from "./redis-grammar.ts";

/** What the theme has these colors for. */
const COLORS: Record<string, string> = {
  "#569CD6": "keyword",
  "#CE9178": "string",
  "#D7BA7D": "escape",
  "#9CDCFE": "name",
  "#B5CEA8": "number",
  "#DCDCAA": "function",
  "#6A9955": "comment",
};

let highlighter: Highlighter;

beforeAll(async () => {
  highlighter = await initShiki({
    langs: [...Object.values(DIALECTS).map(createGrammar), REDIS_GRAMMAR],
    themes: [darkPlus as never],
  });
});

/** The parts of a line that have a color, with what that is for. */
function color(line: string, lang: Dialect["kind"] | "redis" = "sqlite") {
  const [tokens] = highlighter.codeToTokensBase(line, { lang, theme: "dark-plus" });
  return (tokens as { content: string; color: string }[])
    .filter(({ content }) => content.trim())
    .flatMap(({ content, color }) => {
      const name = COLORS[color.toUpperCase()];
      return name ? [`${name} ${content.trim()}`] : [];
    });
}

test("the words of SQLite have a color, and other names do not", () => {
  expect(color("pragma foreign_keys")).toEqual(["keyword pragma"]);
  expect(color("SELECT name, t.order, key FROM t GROUP  BY id")).toEqual([
    "keyword SELECT",
    "keyword FROM",
    "keyword GROUP  BY",
  ]);
  expect(color("id INTEGER PRIMARY KEY AUTOINCREMENT")).toEqual([
    "keyword INTEGER",
    "keyword PRIMARY KEY",
    "keyword AUTOINCREMENT",
  ]);
  expect(color("selected FROMAGE from_")).toEqual([]);
});

test("strings, quoted names, numbers, functions and comments have a color", () => {
  expect(color("'it''s' x'0F' \"a \"\"b\"\" SELECT\" [c SELECT] `d` 'SELECT")).toEqual([
    "string 'it",
    "escape ''",
    "string s'",
    "string x'0F'",
    'name "a ""b"" SELECT"',
    "name [c SELECT]",
    "name `d`",
    "string 'SELECT",
  ]);
  expect(color("json_extract(a, 1.5e3) -- SELECT")).toEqual([
    "function json_extract",
    "number 1.5e3",
    "comment -- SELECT",
  ]);
  expect(color("a1 /* SELECT */ b")).toEqual(["comment /* SELECT */"]);
});

test("Postgres has words, strings, names and comments of its own", () => {
  const colorPostgres = (line: string) => color(line, "postgres");
  expect(colorPostgres("select name::text, $1 from t where a ilike 'b'")).toEqual([
    "keyword select",
    "keyword text",
    "name $1",
    "keyword from",
    "keyword where",
    "keyword ilike",
    "string 'b'",
  ]);
  expect(colorPostgres("E'a\\'b' 'c\\' tags[1] `d` $$it's$$ $x$ $$ $x$ now()")).toEqual([
    "string E'a",
    "escape \\'",
    "string b'",
    "string 'c\\'",
    "number 1",
    "string $$it's$$",
    "string $x$ $$ $x$",
    "function now",
  ]);
  expect(colorPostgres("a /* b /* c */ SELECT */ d")).toEqual(["comment /* b /* c */ SELECT */"]);
});

test("MySQL has strings, names and comments of its own", () => {
  const colorMysql = (line: string) => color(line, "mysql");
  expect(colorMysql("select `a ``b`` SELECT`, \"it's\", 'a\\'b', @a, @@global.b from t # from")).toEqual([
    "keyword select",
    "name `a ``b`` SELECT`",
    'string "it\'s"',
    "string 'a",
    "escape \\'",
    "string b'",
    "name @a",
    "name @@global.b",
    "keyword from",
    "comment # from",
  ]);
  expect(colorMysql("5--1 -- select")).toEqual(["number 5", "number 1", "comment -- select"]);
  expect(colorMysql("/* select */ /*!40101 SET */")).toEqual([
    "comment /* select */",
    "number 40101",
    "keyword SET",
  ]);
});

test("a command for Redis has a color, and what it gets has one if it is a string or a number", () => {
  const colorRedis = (line: string) => color(line, "redis");
  expect(colorRedis('set user:1 "a\\n\\x00b" EX 10')).toEqual([
    "keyword set",
    'string "a',
    "escape \\n\\x00",
    'string b"',
    "number 10",
  ]);
  expect(colorRedis("  CONFIG GET maxmemory")).toEqual(["keyword CONFIG GET"]);
  expect(colorRedis("JSON.GET 'it\\'s' $.a -1.5")).toEqual([
    "keyword JSON.GET",
    "string 'it",
    "escape \\'",
    "string s'",
    "number -1.5",
  ]);
  expect(colorRedis("# it's 1 GET")).toEqual(["comment # it's 1 GET"]);
  expect(colorRedis("GET # 2a")).toEqual(["keyword GET"]);
});
