import { expect, test } from "bun:test";
import { EXTENSIONS } from "@manualpilot/mp-dev-server/file-extensions";
import { findCodeLanguage, findLanguage, LANGUAGES, nameLanguage, searchLanguages } from "./languages.ts";

test("there are only languages with a name, in the order of that", () => {
  const names = LANGUAGES.map(({ name }) => name);
  expect(names).toContain("Plain Text");
  expect(names).toContain("C++");
  expect(new Set(names).size).toBe(names.length);
  expect(names.every(Boolean)).toBe(true);
  expect(names.indexOf("AWK")).toBeLessThan(names.indexOf("Ballerina"));
  expect(LANGUAGES.map(({ id }) => id)).not.toContain("es-tag-css");
});

test.each([
  ["typescript", "TypeScript"],
  ["plaintext", "Plain Text"],
  // One that another version has.
  ["other", "other"],
])("the language %s has the name %s", (id, name) => {
  expect(nameLanguage(id)).toBe(name);
});

test("a search finds the names with all words, those that start with it first", () => {
  const search = (text: string) => searchLanguages(text).map(({ name }) => name);
  expect(search("script")).toContain("TypeScript");
  expect(search(" JSON ").slice(0, 2)).toEqual(["JSON", "JSON Lines"]);
  expect(search("comments json")).toEqual(["JSON with Comments"]);
  expect(search("cpp")).toContain("C++");
  expect(search("nothing like it")).toEqual([]);
  expect(search("")).toHaveLength(LANGUAGES.length);
});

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
  ["Justfile", "just"],
  [".justfile", "just"],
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

test("the server takes the files for its language servers for the same languages", () => {
  for (const [extension, language] of Object.entries(EXTENSIONS)) {
    expect(`${extension} is ${findLanguage(`file${extension}`)}`).toBe(`${extension} is ${language}`);
  }
});
