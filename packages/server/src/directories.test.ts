import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { treaty } from "@elysiajs/eden";
import { createApi } from "./api.ts";
import { openDatabase } from "./database.ts";
import { expandHome } from "./directories.ts";

const { directories } = treaty(createApi(openDatabase(":memory:"))).api;
let root: string;

beforeAll(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), "mp-dev-")));
  for (const name of ["apple", "Apricot", "banana", "banana/split", ".hidden", "a&b c+d #1%20"]) {
    mkdirSync(join(root, name));
  }
  writeFileSync(join(root, "a-file"), "");
  symlinkSync(join(root, "banana"), join(root, "link"));
  symlinkSync(join(root, "a-file"), join(root, "link-to-file"));
  symlinkSync(join(root, "nope"), join(root, "link-to-nothing"));
});

afterAll(() => {
  rmSync(root, { recursive: true });
});

/** The suggestions, without the directory that they are all in. */
async function suggest(path: string, files?: boolean) {
  const { data } = await directories.get({ query: { path, files } });
  return data?.map((suggestion) => {
    expect(suggestion).toStartWith(`${root}/`);
    return suggestion.slice(root.length + 1);
  });
}

test("a / at the end suggests every directory in it, and links to one", async () => {
  expect(await suggest(`${root}/`)).toEqual(["a&b c+d #1%20/", "apple/", "Apricot/", "banana/", "link/"]);
});

test("the start of a name suggests the directories that go with it, in upper or lower case", async () => {
  expect(await suggest(`${root}/ap`)).toEqual(["apple/", "Apricot/"]);
  expect(await suggest(`${root}/AP`)).toEqual(["apple/", "Apricot/"]);
  expect(await suggest(`${root}/a&b c+d #1%`)).toEqual(["a&b c+d #1%20/"]);
  expect(await suggest(`${root}/x`)).toEqual([]);
});

test("files are only suggested when they are asked for, and links to one", async () => {
  expect(await suggest(`${root}/a`, true)).toEqual(["a-file", "a&b c+d #1%20/", "apple/", "Apricot/"]);
  expect(await suggest(`${root}/lin`, true)).toEqual(["link-to-file", "link/"]);
  expect(await suggest(`${root}/a-f`)).toEqual([]);
});

test("a name that is complete is not suggested again", async () => {
  expect(await suggest(`${root}/banana`)).toEqual([]);
  expect(await suggest(`${root}/banana/`)).toEqual(["banana/split/"]);
});

test("a hidden directory is only suggested after a dot", async () => {
  expect(await suggest(`${root}/.`)).toEqual([".hidden/"]);
});

test("~ suggests what is in the home directory, with the ~ in place of its path", async () => {
  const [full, ...short] = await Promise.all(
    [`${homedir()}/`, "~/", "~"].map((path) => directories.get({ query: { path } })),
  );
  expect(full?.data).toBeArray();
  for (const path of full?.data ?? []) expect(path).toStartWith(`${homedir()}/`);
  const expected = full?.data?.map((path) => path.replace(homedir(), "~"));
  for (const { data } of short) expect(data).toEqual(expected ?? null);
});

test("only what is in the home directory is suggested with a ~", async () => {
  const above = dirname(homedir());
  const [full, short] = await Promise.all(
    [`${above}/`, "~/../"].map((path) => directories.get({ query: { path } })),
  );
  expect(full?.data).toContain(`${homedir()}/`);
  expect(short?.data).toContain("~/");
  const others = full?.data?.filter((path) => path !== `${homedir()}/`);
  expect(short?.data?.filter((path) => path !== "~/")).toEqual(others);
});

test.each(["", "apple", "./", "~nobody/", "/nope/nope/", "/\0/"])("%j suggests nothing", async (path) => {
  expect((await directories.get({ query: { path } })).data).toEqual([]);
});

test("a new worktree can only go where there are no files, by its full path", async () => {
  const errorOf = async (path: string) =>
    (await directories["worktree-error"].get({ query: { path } })).data?.error;
  for (const path of ["nope", "nope/nope", "apple", "apple/"])
    expect(await errorOf(join(root, path))).toBeNull();
  // Also if that is another directory, or one that the path is a link to.
  expect(await errorOf(`${root}/banana/`)).toBe(`'${root}/banana' is not empty`);
  expect(await errorOf(join(root, "link"))).toBe(`'${root}/link' is not empty`);
  expect(await errorOf("~")).toBe(`'${homedir()}' is not empty`);
  expect(await errorOf("")).toBe("Enter a directory");
  expect(await errorOf("apple")).toBe("Enter the full path, starting with / or ~");
});

test("only a ~ that is the whole first part of a path is the home directory", () => {
  expect(expandHome("~")).toBe(homedir());
  expect(expandHome("~/a/~")).toBe(`${homedir()}/a/~`);
  expect(expandHome("~a")).toBe("~a");
  expect(expandHome("/~")).toBe("/~");
});
