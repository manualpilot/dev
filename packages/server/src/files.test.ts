import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  appendFileSync,
  chmodSync,
  mkdirSync,
  renameSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { Doc } from "yjs";
import { type FileNode, type Files, watchFiles } from "./files.ts";
import { createTemporaryDirectory, git, initRepository } from "./test-repository.ts";

const TOP = [".github/", "Docs/", "src/", ".gitignore", "A.txt", "b.txt"];
/** Longer than it takes to notice a change. */
const PAUSE = 300;

let root: string;
let worktree: string;
let open: ReturnType<Doc["getMap"]>;
/** Every list that there was, the last one at the end. */
let lists: Files[];
let watcher: ReturnType<typeof watchFiles> | undefined;

beforeEach(() => {
  root = createTemporaryDirectory();
  worktree = join(root, "worktree");
  for (const path of [".git", "src/web/pages", "src/server", "Docs", ".github"]) {
    mkdirSync(join(worktree, path), { recursive: true });
  }
  for (const path of ["b.txt", "A.txt", ".gitignore", "src/index.ts", "src/web/app.tsx", "Docs/a, b?.md"]) {
    write(path);
  }
  open = new Doc().getMap();
  lists = [];
});

afterEach(() => {
  watcher?.stop();
  watcher = undefined;
  rmSync(root, { recursive: true });
});

function write(path: string) {
  writeFileSync(join(worktree, path), "");
}

/** Starts to watch with these directories open, and waits for the first list. */
async function start(...paths: string[]) {
  for (const path of paths) open.set(path, true);
  watcher = watchFiles(worktree, open, (files) => lists.push(files));
  const end = Date.now() + 3000;
  while (lists.length === 0 && Date.now() < end) await Bun.sleep(5);
  return lists.at(-1);
}

/** The paths in the order of the tree, each after that of the directory it is in. */
function flatten(nodes: Files | undefined): string[] {
  return (nodes ?? []).flatMap(({ path, children }) => [path, ...flatten(children)]);
}

/** Waits for a list with these paths, in this order. */
async function expectPaths(paths: string[]) {
  const end = Date.now() + 3000;
  while (!Bun.deepEquals(flatten(lists.at(-1)), paths) && Date.now() < end) await Bun.sleep(5);
  expect(flatten(lists.at(-1))).toEqual(paths);
}

/** The paths of those that Git ignores, in the order of the tree. */
function flattenIgnored(nodes: Files | undefined): string[] {
  return (nodes ?? []).flatMap(({ path, ignored, children }) => [
    ...(ignored ? [path] : []),
    ...flattenIgnored(children),
  ]);
}

/** Waits for a list in which Git ignores these paths, in this order. */
async function expectIgnored(paths: string[]) {
  const end = Date.now() + 3000;
  while (!Bun.deepEquals(flattenIgnored(lists.at(-1)), paths) && Date.now() < end) await Bun.sleep(5);
  expect(flattenIgnored(lists.at(-1))).toEqual(paths);
}

function find(name: string): FileNode | undefined {
  return lists.at(-1)?.find((node) => node.name === name);
}

describe("the list", () => {
  test("has the directories first and then the files, without what Git keeps there", async () => {
    const files = await start();
    expect(flatten(files)).toEqual(TOP);
    expect(files?.[2]).toEqual({ name: "src", path: "src/" });
    expect(files?.[5]).toEqual({ name: "b.txt", path: "b.txt" });
    expect(watcher?.current()).toEqual(files);
  });

  test("only has what is in the directories that are open", async () => {
    expect(flatten(await start("src/", "src/web/", "Docs/", ".github/"))).toEqual([
      ".github/",
      "Docs/",
      "Docs/a, b?.md",
      "src/",
      "src/server/",
      "src/web/",
      "src/web/pages/",
      "src/web/app.tsx",
      "src/index.ts",
      ".gitignore",
      "A.txt",
      "b.txt",
    ]);
    expect(find(".github")?.children).toEqual([]);
    expect(find("src")?.children?.[0]).toEqual({ name: "server", path: "src/server/" });
  });

  test("leaves out open directories that are gone, in a closed one, or not in the worktree", async () => {
    const paths = [
      "gone/",
      "src/web/",
      "b.txt",
      "b.txt/",
      "src",
      "",
      "/",
      "./",
      "../",
      "src/../",
      ".git/",
      "\0",
    ];
    expect(flatten(await start(...paths))).toEqual(TOP);
  });

  test("has a link to a directory as one, even if it is a way back", async () => {
    symlinkSync(".", join(worktree, "src/web/pages/loop"));
    symlinkSync("src/web", join(worktree, "link"));
    symlinkSync("b.txt", join(worktree, "link-to-file"));
    symlinkSync("nope", join(worktree, "link-to-nothing"));
    expect(flatten(await start("link/", "link/pages/", "link/pages/loop/"))).toEqual([
      ".github/",
      "Docs/",
      "link/",
      "link/pages/",
      "link/pages/loop/",
      "link/pages/loop/loop/",
      "link/app.tsx",
      "src/",
      ".gitignore",
      "A.txt",
      "b.txt",
      "link-to-file",
      "link-to-nothing",
    ]);
  });
});

describe("the list changes", () => {
  test("when a directory opens or closes", async () => {
    await start();
    open.set("Docs/", true);
    await expectPaths(TOP.toSpliced(2, 0, "Docs/a, b?.md"));
    open.delete("Docs/");
    await expectPaths(TOP);
  });

  test("when files come, go or get another name, also in an open directory", async () => {
    await start("Docs/");
    write("c.txt");
    await expectPaths([...TOP.toSpliced(2, 0, "Docs/a, b?.md"), "c.txt"]);
    renameSync(join(worktree, "c.txt"), join(worktree, "Docs/c.txt"));
    await expectPaths(TOP.toSpliced(2, 0, "Docs/a, b?.md", "Docs/c.txt"));
    unlinkSync(join(worktree, "Docs/a, b?.md"));
    await expectPaths(TOP.toSpliced(2, 0, "Docs/c.txt"));
  });

  test("in a directory that was open before it was there, or that is there again", async () => {
    await start("new/", "new/deep/", "Docs/");
    mkdirSync(join(worktree, "new/deep"), { recursive: true });
    const withDocs = TOP.toSpliced(2, 0, "Docs/a, b?.md");
    await expectPaths(withDocs.toSpliced(3, 0, "new/", "new/deep/"));
    write("new/deep/a");
    await expectPaths(withDocs.toSpliced(3, 0, "new/", "new/deep/", "new/deep/a"));
    rmSync(join(worktree, "new"), { recursive: true });
    await expectPaths(withDocs);

    // Without a pause, so it is another directory by the time that the change is seen.
    rmSync(join(worktree, "Docs"), { recursive: true });
    mkdirSync(join(worktree, "Docs"));
    await expectPaths(TOP);
    write("Docs/b");
    await expectPaths(TOP.toSpliced(2, 0, "Docs/b"));
  });

  test("to null when the worktree goes, and back when it is there again", async () => {
    await start("Docs/");
    renameSync(worktree, `${worktree}-away`);
    await expectPaths([]);
    expect(lists.at(-1)).toBeNull();
    renameSync(`${worktree}-away`, worktree);
    await expectPaths(TOP.toSpliced(2, 0, "Docs/a, b?.md"));
    write("Docs/b");
    await expectPaths(TOP.toSpliced(2, 0, "Docs/a, b?.md", "Docs/b"));
  });

  // The superuser can read everything.
  test.skipIf(process.getuid?.() === 0)("when the server can no longer read a directory", async () => {
    await start("Docs/");
    chmodSync(join(worktree, "Docs"), 0);
    await expectPaths(TOP);
    expect(find("Docs")).toEqual({ name: "Docs", path: "Docs/", children: null });
    chmodSync(join(worktree, "Docs"), 0o755);
    await expectPaths(TOP.toSpliced(2, 0, "Docs/a, b?.md"));
  });

  test("only a few times when there are many changes", async () => {
    await start("src/");
    for (let i = 0; i < 2000; i++) write(`src/${i}`);
    for (let i = 1; i < 2000; i++) unlinkSync(join(worktree, `src/${i}`));
    await expectPaths(TOP.toSpliced(3, 0, "src/server/", "src/web/", "src/0", "src/index.ts"));
    expect(lists.length).toBeLessThan(10);
  });
});

describe("what Git ignores", () => {
  /** Sets the rules in a .gitignore, which is at the top unless there is another directory for it. */
  function ignore(rules: string[], directory = "") {
    writeFileSync(join(worktree, directory, ".gitignore"), rules.join("\n"));
  }

  beforeEach(() => {
    rmSync(join(worktree, ".git"), { recursive: true });
    initRepository(worktree);
  });

  test("is marked, with all that is in it", async () => {
    ignore(["*.txt", "!b.txt", "web/"]);
    ignore(["index.ts"], "src");
    const files = await start("src/", "src/web/", "src/web/pages/");
    expect(flattenIgnored(files)).toEqual([
      "src/web/",
      "src/web/pages/",
      "src/web/app.tsx",
      "src/index.ts",
      "A.txt",
    ]);
    expect(find("A.txt")).toEqual({ name: "A.txt", path: "A.txt", ignored: true });
    expect(find("b.txt")).toEqual({ name: "b.txt", path: "b.txt" });
  });

  test("does not have what is in the index, or a directory with that in it", async () => {
    git(worktree, "add", "A.txt", "src/web/app.tsx");
    write("src/web/new.ts");
    ignore(["*.txt", "web/"]);
    expect(flattenIgnored(await start("src/", "src/web/"))).toEqual([
      "src/web/pages/",
      "src/web/new.ts",
      "b.txt",
    ]);
  });

  test("can have any name", async () => {
    const names = ["-n.log", ":(top)a.log", "[id].log", "a\nb.log", "ä ö.log"];
    for (const name of names) write(name);
    ignore(["*.log"]);
    expect(flattenIgnored(await start()).toSorted()).toEqual(names.toSorted());
  });

  test("goes by the repository that a directory or a link to one is in", async () => {
    initRepository(join(worktree, "src/nested"));
    write("src/nested/a");
    write("src/nested/b.txt");
    ignore(["a"], "src/nested");
    symlinkSync("src/web", join(worktree, "link"));
    symlinkSync(root, join(worktree, "outside"));
    ignore(["*.txt", "app.tsx"]);
    expect(flattenIgnored(await start("src/", "src/nested/", "link/", "outside/"))).toEqual([
      "link/app.tsx",
      "src/nested/a",
      "A.txt",
      "b.txt",
    ]);
  });

  test("changes with the rules, and with the index", async () => {
    await start("src/");
    await expectIgnored([]);
    // The file is there already, so this only writes to it.
    ignore(["*.txt"]);
    await expectIgnored(["A.txt", "b.txt"]);
    ignore(["index.ts"], "src");
    await expectIgnored(["src/index.ts", "A.txt", "b.txt"]);
    git(worktree, "add", "--force", "A.txt");
    await expectIgnored(["src/index.ts", "b.txt"]);
    git(worktree, "rm", "--cached", "A.txt");
    await expectIgnored(["src/index.ts", "A.txt", "b.txt"]);
    unlinkSync(join(worktree, "src/.gitignore"));
    await expectIgnored(["A.txt", "b.txt"]);
  });

  test("changes with the index of a worktree that has it somewhere else, also after that was gone", async () => {
    const other = join(root, "other");
    git(worktree, "worktree", "add", other);
    worktree = other;
    write("a.txt");
    ignore(["*.txt"]);
    await start();
    await expectIgnored(["a.txt"]);
    git(worktree, "add", "--force", "a.txt");
    await expectIgnored([]);
    renameSync(worktree, `${worktree}-away`);
    await expectPaths([]);
    renameSync(`${worktree}-away`, worktree);
    await expectPaths([".gitignore", "a.txt"]);
    git(worktree, "rm", "--cached", "a.txt");
    await expectIgnored(["a.txt"]);
  });
});

describe("the list stays as it is", () => {
  test("when something else changes", async () => {
    await start("Docs/");
    // What is in a file does not show, and neither does what is in a closed directory.
    appendFileSync(join(worktree, "b.txt"), "text");
    appendFileSync(join(worktree, "Docs/a, b?.md"), "text");
    write("src/new.ts");
    write(".git/index");
    // This is how many editors save a file.
    write("temporary");
    renameSync(join(worktree, "temporary"), join(worktree, "b.txt"));
    mkdirSync(join(root, "worktree-2"));
    open.set("gone/", true);
    await Bun.sleep(PAUSE);
    expect(lists).toHaveLength(1);
  });

  test("after it is stopped", async () => {
    await start("Docs/");
    write("c.txt");
    // Also if there is a change that it was going to look at.
    await Bun.sleep(20);
    watcher?.stop();
    watcher = undefined;
    write("Docs/c.txt");
    open.set("src/", true);
    await Bun.sleep(PAUSE);
    expect(lists).toHaveLength(1);
  });
});
