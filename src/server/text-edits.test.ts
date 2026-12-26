import { expect, test } from "bun:test";
import { findEdits, type TextEdit } from "./text-edits.ts";

/** Makes the last change first, so that the places of the others stay the same. */
function apply(text: string, edits: TextEdit[]) {
  return edits.reduceRight(
    (result, { index, remove, insert }) => result.slice(0, index) + insert + result.slice(index + remove),
    text,
  );
}

test("the edits from any text to another one give that one", () => {
  // All texts of up to 4 lines, some of them empty.
  const lines = ["", "a", "bc"];
  let texts = lines;
  const all = [...texts];
  for (let count = 2; count <= 4; count++) {
    texts = texts.flatMap((text) => lines.map((line) => `${text}\n${line}`));
    all.push(...texts);
  }
  for (const from of all) {
    for (const to of all) {
      const result = apply(from, findEdits(from, to));
      if (result !== to) throw new Error(`from ${JSON.stringify(from)} to ${JSON.stringify(to)}: ${result}`);
    }
  }
  expect(all).toHaveLength(120);
});

test.each([
  ["what is around a change", "const a = 1;\n", "const b = 1;\n", [{ index: 6, remove: 1, insert: "b" }]],
  ["what is before something new", "a", "a\nb", [{ index: 1, remove: 0, insert: "\nb" }]],
  [
    "the text between two changes",
    "a\nb\nc",
    "x\nb\nz",
    [
      { index: 0, remove: 1, insert: "x" },
      { index: 4, remove: 1, insert: "z" },
    ],
  ],
  ["everything if it is the same", "a\nb", "a\nb", []],
  // The first half of these is the same, and then the second one.
  ["no half of an emoji at its start", "a😀b", "a😁b", [{ index: 1, remove: 2, insert: "😁" }]],
  [
    "no half of an emoji at its end",
    "\u{1F600}",
    "\u{1FA00}",
    [{ index: 0, remove: 2, insert: "\u{1FA00}" }],
  ],
])("the edits leave alone %s", (_, from, to, edits) => {
  expect(findEdits(from, to)).toEqual(edits);
  expect(apply(from, edits)).toBe(to);
});
