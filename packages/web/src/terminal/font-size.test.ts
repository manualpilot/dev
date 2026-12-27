import { expect, test } from "bun:test";
import { findFontSize } from "./font-size.ts";

test.each([
  [0.6, 1, 13],
  [0.6, 2, 14],
  [0.6, 1.5, 14],
  [0.586, 1, 13],
  [0.586, 2, 13.5],
])(
  "characters with a width of %d are not shrunk on a screen with a pixel ratio of %d",
  (width, ratio, size) => {
    expect(findFontSize(width, ratio)).toBe(size);
  },
);
