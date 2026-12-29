import { beforeAll, expect, test } from "bun:test";
import { type Highlighter, initShiki } from "modern-monaco/shiki";
import darkPlus from "tm-themes/themes/dark-plus.json";
import { DIALECTS } from "./dialects.ts";
import { createGrammar } from "./grammar.ts";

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
  highlighter = await initShiki({ langs: [createGrammar(DIALECTS.sqlite)], themes: [darkPlus as never] });
});

/** The parts of a line that have a color, with what that is for. */
function color(line: string) {
  const [tokens] = highlighter.codeToTokensBase(line, { lang: "sqlite", theme: "dark-plus" });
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
