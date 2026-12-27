import { expect, test } from "bun:test";
import { canMoveInto, isInPlace, movePath, putInto, toDirectory, toName, toParent } from "./paths.ts";

test.each([
  ["a.ts", "", "a.ts"],
  ["src/", "", "src"],
  ["src/web/", "src/", "web"],
  ["src/web/a, b?\n.ts", "src/web/", "a, b?\n.ts"],
])("%j is in %j, with the name %j", (path, parent, name) => {
  expect(toParent(path)).toBe(parent);
  expect(toName(path)).toBe(name);
});

test("what is put on a file goes to the directory that it is in", () => {
  expect(toDirectory("src/a")).toBe("src/");
  expect(toDirectory("src/web/")).toBe("src/web/");
  expect(toDirectory("a")).toBe("");
  expect(toDirectory("")).toBe("");
});

test("a directory has what is in it, and a file only itself", () => {
  expect(isInPlace("src/web/a", "src/")).toBe(true);
  expect(isInPlace("src/", "src/")).toBe(true);
  expect(isInPlace("src2/a", "src/")).toBe(false);
  expect(isInPlace("a", "a")).toBe(true);
  expect(isInPlace("ab", "a")).toBe(false);
});

test("what is in a directory moves along with it", () => {
  expect(movePath("src/web/a", "src/", "lib/src/")).toBe("lib/src/web/a");
  expect(movePath("src2/a", "src/", "lib/")).toBe("src2/a");
  expect(movePath("a", "a", "src/b")).toBe("src/b");
  expect(putInto("src/web/", "")).toBe("web/");
  expect(putInto("a", "src/web/")).toBe("src/web/a");
});

test("something can move to any other directory, but not into itself", () => {
  expect(canMoveInto("src/a", "")).toBe(true);
  expect(canMoveInto("src/a", "src/web/")).toBe(true);
  expect(canMoveInto("src/web/", "src2/")).toBe(true);
  for (const directory of ["src/", "src/web/", "src/web/a/"]) {
    expect(canMoveInto("src/web/", directory)).toBe(false);
  }
  expect(canMoveInto("a", "")).toBe(false);
});
