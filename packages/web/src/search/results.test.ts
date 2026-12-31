import { expect, test } from "bun:test";
import type { FoundLine } from "@manualpilot/mp-dev-server/search";
import { describeResult, splitText, toEditorRange } from "./results.ts";

const LINE: FoundLine = { number: 3, text: "a word", offset: 4, matches: [{ start: 2, end: 6 }] };

test("the names and the lines count as results", () => {
  expect(describeResult({ files: [], hasMore: false })).toBe("No results");
  expect(describeResult({ files: [{ path: "a/", name: [], lines: [] }], hasMore: false })).toBe("1 result");
  const files = [
    { path: "a", name: [], lines: [LINE] },
    { path: "b", lines: Array.from({ length: 1000 }, () => LINE) },
  ];
  expect(describeResult({ files, hasMore: false })).toBe("1,002 results");
  expect(describeResult({ files, hasMore: true })).toBe("First 1,002 results");
});

test("a text comes apart at its matches", () => {
  const split = (text: string, ...matches: [number, number][]) => {
    const parts = splitText(
      text,
      matches.map(([start, end]) => ({ start, end })),
    );
    return parts.map(({ text, isMatch }) => (isMatch ? `<${text}>` : text));
  };
  expect(split("abcdef")).toEqual(["abcdef"]);
  expect(split("abcdef", [1, 2], [2, 4])).toEqual(["a", "<b>", "<cd>", "ef"]);
  expect(split("abc", [0, 3])).toEqual(["<abc>"]);
  expect(split("")).toEqual([]);
});

test("the editor counts lines and columns from 1, in the whole line", () => {
  expect(toEditorRange(LINE)).toEqual({
    startLineNumber: 3,
    startColumn: 7,
    endLineNumber: 3,
    endColumn: 11,
  });
  expect(toEditorRange({ ...LINE, matches: [] })).toMatchObject({ startColumn: 5, endColumn: 5 });
});
