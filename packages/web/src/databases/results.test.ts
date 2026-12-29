import { expect, test } from "bun:test";
import type { StatementResult } from "@manualpilot/mp-dev-server/databases";
import { describeCell, describeQuery } from "./results.ts";

const toRows = (count: number, hasMore = false): StatementResult => ({
  columns: ["a"],
  rows: Array.from({ length: count }, () => [1]),
  hasMore,
});

test.each([
  [[toRows(1)], "1 row · 3 ms"],
  [[toRows(0)], "0 rows · 3 ms"],
  [[toRows(1000, true)], "First 1,000 rows · 3 ms"],
  [[{ changes: 1 }], "1 row changed · 3 ms"],
  [[{}], "Done · 3 ms"],
  [[], "Done · 3 ms"],
  // Those that there is nothing to say about do not count.
  [[{}, toRows(2)], "2 rows · 3 ms"],
  [[{ changes: 1 }, toRows(2)], "Done · 3 ms"],
])("what came of a query is told in a few words: %j", (results, text) => {
  expect(describeQuery({ results, duration: 3.2 })).toBe(text);
});

test("a short time is not none, and a long one is in seconds", () => {
  expect(describeQuery({ results: [], duration: 0.04 })).toBe("Done · 1 ms");
  expect(describeQuery({ results: [], duration: 12_345 })).toBe("Done · 12.3 s");
});

test("a query that fails only tells about the statements that worked", () => {
  expect(describeQuery({ results: [], error: "no", duration: 1 })).toBe("");
  expect(describeQuery({ results: [toRows(2)], error: "no", duration: 1 })).toBe("2 rows");
});

test.each([
  [null, { text: "NULL", type: "null" }],
  ["NULL", { text: "NULL" }],
  [1.5, { text: "1.5", type: "number" }],
  [{ number: "1.0" }, { text: "1.0", type: "number" }],
  [
    { binary: "00ff", size: 2 },
    { text: "x'00ff'", type: "binary" },
  ],
  [
    { binary: "00ff", size: 2000 },
    { text: "x'00ff'… (2,000 bytes)", type: "binary" },
  ],
] as const)("the value %j shows as what it is", (cell, shown) => {
  expect(describeCell(cell)).toEqual(shown as never);
});
