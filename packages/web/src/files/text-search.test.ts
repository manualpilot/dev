import { expect, test } from "bun:test";
import { findMatches, MAX_MATCHES, type TextSearch } from "./text-search.ts";

/** Returns what is found, and where. */
function find(text: string, pattern: string, options: Partial<TextSearch> = {}) {
  const search = { pattern, isRegex: false, isCaseSensitive: false, isWholeWord: false, ...options };
  return findMatches(text, search)?.map(({ start, end }) => `${start}:${text.slice(start, end)}`);
}

test("a text is found in every line, and as a pattern only if it is one", () => {
  expect(find("one One\n\nbone", "one")).toEqual(["0:one", "4:One", "10:one"]);
  expect(find("one One", "One", { isCaseSensitive: true })).toEqual(["4:One"]);
  expect(find("a.c abc", "a.c")).toEqual(["0:a.c"]);
  expect(find("a.c abc", "a.c", { isRegex: true })).toEqual(["0:a.c", "4:abc"]);
  expect(find("one", "")).toEqual([]);
  expect(find("one", "two")).toEqual([]);
});

test("a regular expression stays in a line, and finds no empty matches", () => {
  const isRegex = true;
  expect(find("a b\nc d", "^\\w|\\w$", { isRegex })).toEqual(["0:a", "2:b", "4:c", "6:d"]);
  expect(find("a\nb", "a\\sb|[^a]", { isRegex })).toEqual(["2:b"]);
  expect(find("baab", "a*", { isRegex })).toEqual(["1:aa"]);
  expect(find("a", "(", { isRegex })).toBeUndefined();
});

test("a whole word has no letters, digits or underscores next to it", () => {
  const isWholeWord = true;
  expect(find("one ones _one one1 (one) éone one", "one", { isWholeWord })).toEqual([
    "0:one",
    "20:one",
    "30:one",
  ]);
  expect(find("𝒳one 😀one", "one", { isWholeWord })).toEqual(["8:one"]);
  // Only the letters in it can be a part of a longer word.
  expect(find("a(b) (c", "(", { isWholeWord })).toEqual(["1:(", "5:("]);
});

test("there is an end to the matches", () => {
  expect(find("a".repeat(MAX_MATCHES + 1), "a")).toHaveLength(MAX_MATCHES);
});
