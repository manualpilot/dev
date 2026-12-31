import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { createTemporaryDirectory, git, initRepository } from "../test-repository.ts";
import { MAX_SIZE } from "../text-format.ts";
import { findLines, MAX_RESULTS, searchFiles } from "./search-process.ts";
import type { FoundFile, Search } from "./types.ts";

let directory: string;

beforeEach(() => {
  directory = initRepository(createTemporaryDirectory());
});

afterEach(() => rmSync(directory, { recursive: true }));

function write(path: string, content: string | Uint8Array = "") {
  mkdirSync(dirname(join(directory, path)), { recursive: true });
  writeFileSync(join(directory, path), content);
}

function search(pattern: string, options: Partial<Search> = {}) {
  const defaults = {
    isRegex: false,
    isCaseSensitive: false,
    excluded: [],
    includesIgnored: false,
  };
  return searchFiles(directory, { pattern, ...defaults, ...options });
}

/** What was found, as "path" for a name and "path:number" for a line. */
async function list(pattern: string, options?: Partial<Search>) {
  const { files } = await search(pattern, options);
  const toRows = ({ path, name, lines }: FoundFile) => [
    ...(name ? [path] : []),
    ...lines.map(({ number }) => `${path}:${number}`),
  ];
  return files.flatMap(toRows);
}

test("the names of files and directories are found, and the lines, in the order of the worktree", async () => {
  write("zebra.txt", "a\nthe Zebra\n");
  write("animals/zebras/a.txt", "none");
  write("animals/lion.txt", "eats a zebra");
  mkdirSync(join(directory, "empty zebra"));
  expect(await search("zebra")).toEqual({
    files: [
      { path: "animals/zebras/", name: [{ start: 0, end: 5 }], lines: [] },
      {
        path: "animals/lion.txt",
        lines: [{ number: 1, text: "eats a zebra", offset: 0, matches: [{ start: 7, end: 12 }] }],
      },
      { path: "empty zebra/", name: [{ start: 6, end: 11 }], lines: [] },
      {
        path: "zebra.txt",
        name: [{ start: 0, end: 5 }],
        lines: [{ number: 2, text: "the Zebra", offset: 0, matches: [{ start: 4, end: 9 }] }],
      },
    ],
    hasMore: false,
  });
  // Only the name itself counts, and not the directories that it is in.
  expect(await list("animals")).toEqual(["animals/"]);
  expect(await list("nothing")).toEqual([]);
});

test("the case counts if it should", async () => {
  write("a.txt", "Über\nüber\nÜBER");
  write("Über.txt");
  expect(await list("über")).toEqual(["a.txt:1", "a.txt:2", "a.txt:3", "Über.txt"]);
  expect(await list("über", { isCaseSensitive: true })).toEqual(["a.txt:2"]);
});

test("a pattern is only a regular expression if it should be", async () => {
  write("a.txt", "a.b*(c) [d] {e} ^f$ g|h \\i j-k l/m\naxb\n12-34");
  expect(await list("a.b")).toEqual(["a.txt:1"]);
  expect(await list("a.b", { isRegex: true })).toEqual(["a.txt:1", "a.txt:2"]);
  expect(await list("a.b*(c) [d] {e} ^f$ g|h \\i j-k l/m")).toEqual(["a.txt:1"]);
  expect(await list("^\\d+\\-\\d+$", { isRegex: true })).toEqual(["a.txt:3"]);
  expect(await list("^a\\.txt$", { isRegex: true })).toEqual(["a.txt"]);
  expect(await list("^\\p{L}{3}$", { isRegex: true })).toEqual(["a.txt:2"]);
  await expect(list("(", { isRegex: true })).rejects.toThrow(SyntaxError);
});

test("paths can be excluded, with all that is in them", async () => {
  for (const path of ["src/a.ts", "src/a.css", "src/dist/a.ts", "lib/a.ts"]) write(path, "word");
  mkdirSync(join(directory, "word"));
  const all = ["lib/a.ts:1", "src/dist/a.ts:1", "src/a.css:1", "src/a.ts:1", "word/"];
  expect(await list("word", { excluded: [] })).toEqual(all);
  expect(await list("word", { excluded: ["dist"] })).toEqual(all.toSpliced(1, 1));
  expect(await list("word", { excluded: ["dist", "lib/", "*.css"] })).toEqual(["src/a.ts:1", "word/"]);
  expect(await list("word", { excluded: ["./SRC", "*Wor*"] })).toEqual(["lib/a.ts:1"]);
  // Only one glob is in each.
  expect(await list("word", { excluded: ["dist, lib"] })).toEqual(all);
});

test("what Git ignores is left out, unless it is in a commit, and so is what Git keeps", async () => {
  write(".gitignore", "*.log\ndist/\n");
  write("kept.log", "ref: word");
  git(directory, "add", "--force", ".");
  for (const path of ["a.log", "new/b.log", "new/a.txt", "dist/a.txt", "src/dist/a.txt"]) write(path, "word");
  expect(await list("word")).toEqual(["new/a.txt:1", "kept.log:1"]);
  expect(await list("dist")).toEqual([".gitignore:2"]);
  expect(await list("ref: ")).toEqual(["kept.log:1"]);
});

test("what Git ignores is found too if it should be, but not what Git keeps", async () => {
  write(".gitignore", "*.log\ndist/\n");
  initRepository(join(directory, "other"));
  write("other/.gitignore", "b.txt\n");
  for (const path of ["a.log", "a.txt", "dist/a.txt", "other/b.txt"]) write(path, "refs");
  const options = { includesIgnored: true };
  expect(await list("refs", options)).toEqual(["dist/a.txt:1", "other/b.txt:1", "a.log:1", "a.txt:1"]);
  expect(await list("dist", options)).toEqual(["dist/", ".gitignore:2"]);
  expect(await list("refs", { ...options, excluded: ["dist"] })).not.toContain("dist/a.txt:1");
});

test("another repository in it has its own files to ignore", async () => {
  write(".gitignore", "a.txt\n");
  initRepository(join(directory, "other"));
  write("other/.gitignore", "b.txt\n");
  for (const path of ["a.txt", "b.txt", "other/a.txt", "other/b.txt"]) write(path, "word");
  expect(await list("word")).toEqual(["other/a.txt:1", "b.txt:1"]);
});

test("links are found by their names, and lead nowhere", async () => {
  write("src/a.txt", "word");
  symlinkSync("src", join(directory, "link-directory"));
  symlinkSync("src/a.txt", join(directory, "link-file"));
  symlinkSync("gone", join(directory, "link-broken"));
  symlinkSync(".", join(directory, "src/link-self"));
  expect(await list("word")).toEqual(["src/a.txt:1"]);
  expect(await list("link-")).toEqual(["link-directory/", "src/link-self/", "link-broken", "link-file"]);
});

test("only what the editor can show has lines", async () => {
  write("binary", new Uint8Array([119, 111, 114, 100, 0]));
  write("large", `word${" ".repeat(MAX_SIZE)}`);
  write("windows.txt", "\uFEFFword\r\nword\r\n");
  expect(await list("^word$", { isRegex: true })).toEqual(["windows.txt:1", "windows.txt:2"]);
});

test("there is a limit to how much is found", async () => {
  write("a.txt", "word\n".repeat(MAX_RESULTS - 2));
  write("word-b.txt", "word\n");
  expect((await search("word")).hasMore).toBe(false);
  write("word-b.txt", "word\nword");
  const { files, hasMore } = await search("word");
  expect(hasMore).toBe(true);
  expect(files.map(({ name, lines }) => [name !== undefined, lines.length])).toEqual([
    [false, MAX_RESULTS - 2],
    [true, 1],
  ]);
  write("a.txt", "word\n".repeat(MAX_RESULTS));
  expect((await search("word")).files).toHaveLength(1);
  write("a.txt", "word\n".repeat(3 * MAX_RESULTS));
  expect((await search("word")).files[0]?.lines).toHaveLength(MAX_RESULTS);
});

test("a line shows without what it is indented by, and only a part of a long one", () => {
  expect(findLines("\t  a b a", /a/gu)).toEqual([
    {
      number: 1,
      text: "a b a",
      offset: 3,
      matches: [
        { start: 0, end: 1 },
        { start: 4, end: 5 },
      ],
    },
  ]);
  // What was found can be a part of that.
  expect(findLines("   a", / a/gu)).toEqual([
    { number: 1, text: " a", offset: 2, matches: [{ start: 0, end: 2 }] },
  ]);
  const [line] = findLines(`${"x".repeat(1000)}word${"y".repeat(1000)}word`, /word/gu);
  expect(line).toMatchObject({ offset: 950, matches: [{ start: 50, end: 54 }] });
  expect(line?.text).toHaveLength(300);
  expect(findLines("x".repeat(1000), /x+/gu)).toMatchObject([
    { offset: 0, matches: [{ start: 0, end: 300 }] },
  ]);
});

test("a line can be found without anything to mark in it", () => {
  expect(findLines("a\n\nb", /^$/gu)).toEqual([{ number: 2, text: "", offset: 0, matches: [] }]);
  expect(findLines("😀b", /a*/gu)).toEqual([{ number: 1, text: "😀b", offset: 0, matches: [] }]);
});
