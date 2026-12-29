import { expect, test } from "bun:test";
import { findCodeLanguage, findLanguage } from "./monaco.ts";

test.each([
  ["app.ts", "typescript"],
  ["app.tsx", "tsx"],
  ["css.d.ts", "typescript"],
  ["README.MD", "markdown"],
  // Those without an extension.
  ["Makefile", "make"],
  ["Dockerfile", "docker"],
  // Those that the editor does not know.
  ["main.h", "c"],
  ["icon.SVG", "xml"],
  [".gitignore", "plaintext"],
  ["LICENSE", "plaintext"],
  ["file.unknown", "plaintext"],
  ["constructor", "plaintext"],
  ["file.constructor", "plaintext"],
])("the language of the file %s is %s", (name, language) => {
  expect(findLanguage(name)).toBe(language);
});

test.each([
  ["ts", "typescript"],
  ["TypeScript", "typescript"],
  ["bash", "shellscript"],
  ["c++", "cpp"],
  ["h", "c"],
  ["text", undefined],
  ["constructor", undefined],
])("the language of a block of code with the name %s is %s", (name, language) => {
  expect(findCodeLanguage(name)).toBe(language);
});
