import { expect, test } from "bun:test";
import { nameHeadings, toLines } from "./anchors.ts";

test.each([
  ["Getting Started", "getting-started"],
  [" What's new, in v1.2? ", "whats-new-in-v12"],
  ["snake_case & kebab-case", "snake_case--kebab-case"],
  ["🚀 Features", "-features"],
  ["Über die Größe", "über-die-größe"],
  ["日本語", "日本語"],
])("the heading %j has the name %j", (heading, name) => {
  expect(nameHeadings([heading])).toEqual([name]);
});

test("headings with the same name get a number, which no other has", () => {
  const names = nameHeadings(["Usage", "Usage 1", "Usage", "usage", "Usage 1"]);
  expect(names).toEqual(["usage", "usage-1", "usage-2", "usage-3", "usage-1-1"]);
});

test.each([
  ["L10", { start: 10, end: 10 }],
  ["L10-L20", { start: 10, end: 20 }],
  ["L10C2-L20C5", { start: 10, end: 20 }],
  ["L", undefined],
  ["Line10", undefined],
  ["", undefined],
])("the anchor %j is for the lines %j", (anchor, lines) => {
  expect(toLines(anchor)).toEqual(lines);
});
