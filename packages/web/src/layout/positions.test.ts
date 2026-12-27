import { expect, test } from "bun:test";
import { findPositions } from "./positions.ts";

const ROW = [
  { id: "a", position: 0 },
  { id: "b", position: 1 },
];

test("only the thing that moves gets a new position, as long as there is room for it", () => {
  expect(findPositions([], "new", 0)).toEqual([{ id: "new", position: 0 }]);
  expect(findPositions(ROW, "new", 0)).toEqual([{ id: "new", position: -1 }]);
  expect(findPositions(ROW, "new", 1)).toEqual([{ id: "new", position: 0.5 }]);
  expect(findPositions(ROW, "new", 2)).toEqual([{ id: "new", position: 2 }]);
});

test("a place past the end of the row is the end", () => {
  expect(findPositions(ROW, "new", 5)).toEqual([{ id: "new", position: 2 }]);
});

test("the others make room for one between them if they have the same position", () => {
  const others = ["a", "b", "c"].map((id) => ({ id, position: 1 }));
  expect(findPositions(others, "new", 1)).toEqual([
    { id: "a", position: 0 },
    { id: "new", position: 1 },
    { id: "b", position: 2 },
    { id: "c", position: 3 },
  ]);
});
