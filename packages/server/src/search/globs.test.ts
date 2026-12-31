import { expect, test } from "bun:test";
import { matchGlobs } from "./globs.ts";

const PATHS = [
  "a.ts",
  "b.tsx",
  "src",
  "src/a.ts",
  "src/deep/b.css",
  "lib/src",
  ".env",
  "my notes/a, b.md",
  "README.md",
];

test.each([
  [["*.ts"], ["a.ts", "src/a.ts"]],
  [["*.{ts,tsx}"], ["a.ts", "b.tsx", "src/a.ts"]],
  [
    ["*.css", ".env"],
    ["src/deep/b.css", ".env"],
  ],
  [["src"], ["src", "lib/src"]],
  [["src/"], ["src", "lib/src"]],
  [["./src"], ["src"]],
  [["/src/*.ts"], ["src/a.ts"]],
  [["src/**"], ["src/a.ts", "src/deep/b.css"]],
  [["a, b.md"], ["my notes/a, b.md"]],
  [["*.TS"], ["a.ts", "src/a.ts"]],
  [["*readme*"], ["README.md"]],
  [["[P-R]eadme.*"], ["README.md"]],
  [["*"], PATHS],
  [["{ts"], []],
  [[], []],
  [["", "/", "./"], []],
])("the paths that go with %j", (globs, paths) => {
  expect(PATHS.filter(matchGlobs(globs))).toEqual(paths);
});
