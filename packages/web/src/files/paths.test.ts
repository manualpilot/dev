import { expect, test } from "bun:test";
import {
  canMoveInto,
  followLink,
  isInPlace,
  movePath,
  putInto,
  toAnchor,
  toDirectory,
  toName,
  toParent,
} from "./paths.ts";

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

test.each([
  ["b.md", "docs/b.md"],
  ["./b.md#part", "docs/b.md"],
  ["web/b.md?raw=true", "docs/web/b.md"],
  ["../src/a.ts", "src/a.ts"],
  ["/src/a.ts", "src/a.ts"],
  ["a%20b%3F.md", "docs/a b?.md"],
  ["100%.md", "docs/100%.md"],
  ["..a", "docs/..a"],
  // Those that do not lead to a file in the worktree.
  ["", undefined],
  ["#part", undefined],
  ["web/", undefined],
  [".", undefined],
  ["..", undefined],
  ["../../a.ts", undefined],
  ["/../a.ts", undefined],
  ["../.git/config", undefined],
  ["https://example.com/a.ts", undefined],
  ["//example.com/a.ts", undefined],
  ["mailto:a@example.com", undefined],
])("the link %j in docs/ leads to %j", (link, path) => {
  expect(followLink(link, "docs/")).toBe(path);
});

test.each([
  ["#part", "part"],
  ["../b.md?raw=true#%C3%BCber-a", "über-a"],
  ["#100%", "100%"],
  ["b.md#", ""],
  ["b.md", undefined],
])("the link %j leads to the part %j", (link, anchor) => {
  expect(toAnchor(link)).toBe(anchor);
});
