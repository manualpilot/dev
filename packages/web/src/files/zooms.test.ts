import { describe, expect, test } from "bun:test";
import { findFit, keepInPlace, zoomByWheel, zoomIn, zoomOut } from "./zooms.ts";

test("an image fits with a margin, and is never larger than it is", () => {
  const view = { width: 432, height: 232 };
  expect(findFit({ width: 800, height: 100 }, view)).toBe(0.5);
  expect(findFit({ width: 100, height: 800 }, view)).toBe(0.25);
  expect(findFit({ width: 16, height: 16 }, view)).toBe(1);
  expect(findFit({ width: 100, height: 100 }, { width: 10, height: 10 })).toBeGreaterThan(0);
});

test("the buttons go to the next step, up to the last one", () => {
  expect([zoomIn(1), zoomIn(0.3), zoomIn(32)]).toEqual([1.5, 0.5, 32]);
  expect([zoomOut(1), zoomOut(0.3), zoomOut(0.02)]).toEqual([0.75, 0.25, 0.02]);
});

describe("the wheel", () => {
  const turn = (scale: number, deltaY: number, deltaMode = 0) => zoomByWheel(scale, { deltaY, deltaMode });

  test("zooms in and out by the same amount", () => {
    expect(turn(1, -100)).toBeGreaterThan(1.2);
    expect(turn(turn(1, -100), 100)).toBeCloseTo(1);
    expect(turn(1, -3, 1)).toBe(turn(1, -100));
    expect(turn(1, -2)).toBeCloseTo(1.02);
  });

  test("stops at the limits, but does not jump to them", () => {
    expect(turn(32, -100)).toBe(32);
    expect(turn(0.05, 100)).toBe(0.05);
    expect(turn(0.02, 100)).toBe(0.02);
    expect(turn(0.02, -100)).toBeGreaterThan(0.02);
    expect(turn(0.02, -100)).toBeLessThan(0.03);
  });
});

test("what is at a point of the view stays there", () => {
  // The middle of an image that was in the middle.
  expect(keepInPlace(0, 100, 200, 100, 400)).toBe(100);
  // The left edge.
  expect(keepInPlace(0, 50, 200, 100, 400)).toBe(0);
  // It is at 150 of 400, and then at 300 of 800.
  expect(keepInPlace(100, 50, 200, 400, 800)).toBe(250);
  expect(keepInPlace(250, 50, 200, 800, 400)).toBe(100);
  // It fits again.
  expect(keepInPlace(100, 100, 200, 400, 100)).toBe(0);
});
