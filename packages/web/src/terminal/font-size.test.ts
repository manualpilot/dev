import { expect, test } from "bun:test";
import { findFontSize } from "./font-size.ts";

test.each([
  [14, 0.6, 1, 13],
  [14, 0.6, 2, 14],
  [14, 0.6, 1.5, 14],
  [14, 0.586, 1, 13],
  [14, 0.586, 2, 13.5],
  [8, 0.6, 1, 8],
  [16, 0.6, 1, 16],
  [32, 0.6, 2, 31.5],
])(
  "at size %d, characters with a width of %d are not shrunk on a screen with a pixel ratio of %d",
  (wanted, width, ratio, size) => {
    expect(findFontSize(wanted, width, ratio)).toBe(size);
  },
);
