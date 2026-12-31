import { expect, test } from "bun:test";
import { toExcludedGlob } from "./excluded.ts";

test.each([
  ["test", "*test*"],
  [" search.spec ", "*search.spec*"],
  [".env", "*.env*"],
  ["my notes", "*my notes*"],
  ["*.md", "*.md"],
  ["test*", "test*"],
  ["?.ts", "?.ts"],
  ["[ab].ts", "[ab].ts"],
  ["{a,b}", "{a,b}"],
  ["dist/", "dist/"],
  ["./dist", "./dist"],
  ["src/search", "src/search"],
  [" ", ""],
])("'%s' is for %s", (typed, glob) => {
  expect(toExcludedGlob(typed)).toBe(glob);
});
