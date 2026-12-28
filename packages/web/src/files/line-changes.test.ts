import { expect, test } from "bun:test";
import { findLineChanges, type LineChange } from "./line-changes.ts";

test.each<[string, string, string, [LineChange["type"], number, number][]]>([
  ["nothing", "a\nb", "a\nb", []],
  ["a changed line", "a\nb\nc", "a\nx\nc", [["modified", 2, 2]]],
  ["a line that became more of them", "a\nb\nc", "a\nx\ny\nc", [["modified", 2, 3]]],
  ["new lines", "a\nb", "a\nx\ny\nb", [["added", 2, 3]]],
  ["a new line at the end", "a\n", "a\nb\n", [["added", 2, 2]]],
  ["lines that are gone", "a\nb\nc\nd", "a\nd", [["removed-below", 1, 1]]],
  ["the first line that is gone", "a\nb", "b", [["removed-above", 1, 1]]],
  ["the last line that is gone", "a\nb", "a", [["removed-below", 1, 1]]],
  ["a text where there was none", "", "a\nb\n", [["added", 1, 2]]],
  [
    "more than one change",
    "a\nb\nc\nd\ne",
    "x\nb\nd\ne\nf",
    [
      ["modified", 1, 1],
      ["removed-below", 2, 2],
      ["added", 5, 5],
    ],
  ],
])("finds %s", (_, before, now, expected) => {
  const changes = findLineChanges(before.split("\n"), now.split("\n"));
  expect(changes).toEqual(expected.map(([type, first, last]) => ({ type, first, last })));
});
