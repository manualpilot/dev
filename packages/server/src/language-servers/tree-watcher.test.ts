import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdirSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { createTemporaryDirectory } from "../test-repository.ts";
import { watchTree } from "./tree-watcher.ts";

let root: string;
let stops: (() => void)[];

beforeEach(() => {
  root = createTemporaryDirectory();
  stops = [];
});
afterEach(() => {
  for (const stop of stops) stop();
  rmSync(root, { recursive: true });
});

function write(path: string, text = "") {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), text);
}

/** Returns a function that waits for what happens to some files, as the type of the last change to each. */
async function watch(maxDirectories?: number) {
  const seen = new Map<string, number>();
  const { ready, stop } = watchTree(
    root,
    (changes) => {
      for (const { path, type } of changes) seen.set(path.slice(root.length + 1), type);
    },
    maxDirectories,
  );
  stops.push(stop);
  await ready;
  return async (expected: Record<string, number>) => {
    const end = Date.now() + 3000;
    const isDone = () => Object.entries(expected).every(([path, type]) => seen.get(path) === type);
    while (!isDone() && Date.now() < end) await Bun.sleep(5);
    expect(Object.fromEntries(seen)).toEqual(expected);
    seen.clear();
  };
}

test("it tells new files, changed ones and those that are gone apart", async () => {
  write("a/b/c.ts");
  const expectChanges = await watch();
  write("a/b/d.ts");
  await expectChanges({ "a/b/d.ts": 1 });
  write("a/b/c.ts", "1");
  await expectChanges({ "a/b/c.ts": 2 });
  // As many programs save a file.
  write("a/b/.tmp", "2");
  renameSync(join(root, "a/b/.tmp"), join(root, "a/b/c.ts"));
  await expectChanges({ "a/b/c.ts": 2 });
  rmSync(join(root, "a/b/c.ts"));
  await expectChanges({ "a/b/c.ts": 3 });
});

test("directories take their files along", async () => {
  write("a/b/c.ts");
  const expectChanges = await watch();
  renameSync(join(root, "a"), join(root, "x"));
  await expectChanges({ "a/b/c.ts": 3, "x/b/c.ts": 1 });
  write("x/b/c.ts", "1");
  await expectChanges({ "x/b/c.ts": 2 });
  write("new/one/two.ts");
  await expectChanges({ "new/one/two.ts": 1 });
  rmSync(join(root, "x"), { recursive: true });
  await expectChanges({ "x/b/c.ts": 3 });
});

test("packages are there, but not what Git keeps, what Cargo builds, or where links lead to", async () => {
  write("node_modules/p/index.d.ts");
  write(".git/HEAD");
  write("target/CACHEDIR.TAG");
  write("target/debug/a.rs");
  write("other/target/a.rs");
  symlinkSync("/", join(root, "link"));
  const expectChanges = await watch();
  write(".git/HEAD", "1");
  write("target/debug/a.rs", "1");
  write("target/debug/b.rs", "1");
  write("other/target/a.rs", "1");
  write("node_modules/p/index.d.ts", "1");
  await expectChanges({ "node_modules/p/index.d.ts": 2, "other/target/a.rs": 2 });
});

test("it stops at some number of directories, the packages last", async () => {
  write("node_modules/p/index.d.ts");
  write("src/deep/a.ts");
  const expectChanges = await watch(3);
  write("node_modules/p/index.d.ts", "1");
  write("src/deep/a.ts", "1");
  await expectChanges({ "src/deep/a.ts": 2 });
});
