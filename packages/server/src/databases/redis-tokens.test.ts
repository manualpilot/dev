import { expect, test } from "bun:test";
import { escapeBytes, readArgument } from "./redis-escapes.ts";
import { splitCommands, tokenizeRedis } from "./redis-tokens.ts";

test("each line is a command, unless it is a comment or its end is in quotes", () => {
  expect(splitCommands("GET a\r\n\n  SET  b\t1 \n# it's a comment\n  # \"another\nSET c # d")).toEqual([
    ["GET", "a"],
    ["SET", "b", "1"],
    ["SET", "c", "#", "d"],
  ]);
  expect(splitCommands("EVAL \"return {\n  # 'a\n}\" 0\nGET 'b\n \\' c'\nGET d")).toEqual([
    ["EVAL", '"return {\n  # \'a\n}"', "0"],
    ["GET", "'b\n \\' c'"],
    ["GET", "d"],
  ]);
  expect(splitCommands(" \n# nothing")).toEqual([]);
});

test("every part has its place in the text, also while quotes are still open", () => {
  const text = 'GET a:"b c"\n# d\nSET "e \\" f\ng';
  const tokens = tokenizeRedis(text);
  expect(tokens.map(({ type, text }) => [type, text])).toEqual([
    ["argument", "GET"],
    ["argument", 'a:"b c"'],
    ["end", "\n"],
    ["comment", "# d"],
    ["end", "\n"],
    ["argument", "SET"],
    ["argument", '"e \\" f\ng'],
  ]);
  for (const { text: part, start, end } of tokens) expect(text.slice(start, end)).toBe(part);
  expect(tokenizeRedis('"a\\').map(({ text }) => text)).toEqual(['"a\\']);
});

test("a lot of white space does not take long", () => {
  const space = " ".repeat(100_000);
  expect(splitCommands(`${space}# a\nGET${space}#`)).toEqual([["GET", "#"]]);
});

test.each([
  ["a\\n", "a\\n"],
  ['"a\\n\\x41\\q\\"\\\\"', 'a\nAq"\\'],
  ["'a\\n\\' \"b\"'", 'a\\n\' "b"'],
  ['a:"b c"', "a:b c"],
  ['""', ""],
  ['"größe 👍"', "größe 👍"],
])("the argument %s stands for what redis-cli makes of it", (text, value) => {
  expect(readArgument(text)?.toString()).toBe(value);
});

test.each(['"a', "'a", "'a\\'", '"a\\"', '"a"b', '{"a":1}', "it's"])(
  "the quotes do not fit together in %s",
  (text) => {
    expect(readArgument(text)).toBeUndefined();
  },
);

test("bytes are the same again after they were escaped, and a text stays as it is", () => {
  const binary = Buffer.from(Array.from({ length: 256 }, (_, byte) => byte));
  const texts = ["user:1", "größe 👍", 'it\'s "a"\\b', "a\r\n\t\x07\x00b", "\u0085"];
  for (const bytes of [binary, ...texts.map((text) => Buffer.from(text))]) {
    expect(readArgument(`"${escapeBytes(bytes)}"`)).toEqual(bytes);
  }
  expect(texts.slice(0, 4).map((text) => escapeBytes(Buffer.from(text)))).toEqual([
    "user:1",
    "größe 👍",
    'it\'s \\"a\\"\\\\b',
    "a\\r\\n\\t\\a\\x00b",
  ]);
  expect(escapeBytes(Buffer.from([0xac, 0xed, 0x00, 0x05, 0x74]))).toBe("\\xac\\xed\\x00\\x05t");
});
