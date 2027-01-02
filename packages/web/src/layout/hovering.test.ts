import { expect, test } from "bun:test";
import { fit, resize } from "./hovering.ts";

const ROOM = { width: 1000, height: 600 };
const BOX = { x: 100, y: 100, width: 400, height: 300 };

test("a box stays in the room, and is as large as that at most", () => {
  expect(fit(BOX, ROOM)).toEqual(BOX);
  expect(fit({ ...BOX, x: -20, y: -5 }, ROOM)).toEqual({ ...BOX, x: 0, y: 0 });
  expect(fit({ ...BOX, x: 900, y: 900 }, ROOM)).toEqual({ ...BOX, x: 600, y: 300 });
  expect(fit(BOX, { width: 300, height: 200 })).toEqual({ x: 0, y: 0, width: 300, height: 200 });
});

test("an edge or a corner moves, and the other sides stay", () => {
  expect(resize(BOX, "e", [50, 50], ROOM)).toEqual({ ...BOX, width: 450 });
  expect(resize(BOX, "s", [50, 50], ROOM)).toEqual({ ...BOX, height: 350 });
  expect(resize(BOX, "w", [50, 50], ROOM)).toEqual({ ...BOX, x: 150, width: 350 });
  expect(resize(BOX, "n", [50, -50], ROOM)).toEqual({ ...BOX, y: 50, height: 350 });
  expect(resize(BOX, "nw", [-50, -50], ROOM)).toEqual({ x: 50, y: 50, width: 450, height: 350 });
  expect(resize(BOX, "se", [50, 50], ROOM)).toEqual({ ...BOX, width: 450, height: 350 });
});

test("an edge stops at the end of the room, and at the smallest size", () => {
  expect(resize(BOX, "se", [900, 900], ROOM)).toEqual({ ...BOX, width: 900, height: 500 });
  expect(resize(BOX, "nw", [-900, -900], ROOM)).toEqual({ x: 0, y: 0, width: 500, height: 400 });
  expect(resize(BOX, "se", [-900, -900], ROOM)).toEqual({ ...BOX, width: 240, height: 120 });
  expect(resize(BOX, "nw", [900, 900], ROOM)).toEqual({ x: 260, y: 280, width: 240, height: 120 });
});

test("one that is smaller than that already does not grow by itself", () => {
  const small = { x: 0, y: 0, width: 200, height: 100 };
  expect(resize(small, "e", [-10, 0], { width: 200, height: 100 })).toEqual(small);
});
