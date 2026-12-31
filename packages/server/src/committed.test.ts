import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { watchCommitted } from "./committed.ts";
import { runDirectly } from "./run.ts";
import { createTemporaryDirectory, git, initRepository } from "./test-repository.ts";

let root: string;
let repository: string;
let stops: (() => void)[];

beforeEach(() => {
  root = createTemporaryDirectory();
  repository = initRepository(join(root, "repository"));
  mkdirSync(join(repository, "src"));
  stops = [];
});

afterEach(() => {
  for (const stop of stops) stop();
  rmSync(root, { recursive: true });
});

function write(path: string, content: string | Uint8Array) {
  writeFileSync(join(repository, path), content);
}

function commit() {
  git(repository, "add", ".");
  git(repository, "commit", "--message=Files");
}

/** Returns a function that waits until these are all texts that there were. */
function watch(path: string) {
  const texts: (string | null)[] = [];
  const watcher = watchCommitted(runDirectly, join(repository, path), (text) => texts.push(text));
  stops.push(watcher.stop);
  return async (...expected: (string | null)[]) => {
    const end = Date.now() + 3000;
    while (texts.length < expected.length && Date.now() < end) await Bun.sleep(5);
    expect(texts).toEqual(expected);
    expect(watcher.current()).toBe(expected.at(-1));
  };
}

test("the text is that of the last commit, whatever is in the file and the index", async () => {
  write("src/a.txt", "one\n");
  commit();
  write("src/a.txt", "two\n");
  git(repository, "add", ".");
  const expectTexts = watch("src/a.txt");
  await expectTexts("one\n");
  commit();
  await expectTexts("one\n", "two\n");
  git(repository, "reset", "--soft", "HEAD~1");
  await expectTexts("one\n", "two\n", "one\n");
});

test("a new file has none until it is committed", async () => {
  write("new.txt", "one\n");
  git(repository, "add", ".");
  const expectTexts = watch("new.txt");
  await expectTexts(null);
  commit();
  await expectTexts(null, "one\n");
});

test("the text is like that in the document, also for a name that could mean something to Git", async () => {
  write("src/:(top) ä*?.txt", "\uFEFFone\r\ntwo\r\n");
  write("src/:(top) äbc.txt", "other");
  commit();
  await watch("src/:(top) ä*?.txt")("one\ntwo\n");
});

test("there is none for what is not text, a link, or a file without a repository", async () => {
  write("binary", new Uint8Array([1, 0, 2]));
  write("a.txt", "one\n");
  symlinkSync("a.txt", join(repository, "link"));
  commit();
  writeFileSync(join(root, "outside.txt"), "one\n");
  for (const path of ["binary", "link", "../outside.txt", "gone/a.txt"]) await watch(path)(null);
});
