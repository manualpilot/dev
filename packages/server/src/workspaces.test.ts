import { afterAll, beforeEach, expect, setSystemTime, test } from "bun:test";
import { mkdirSync, renameSync, rmSync, symlinkSync } from "node:fs";
import { homedir } from "node:os";
import { join, relative } from "node:path";
import { treaty } from "@elysiajs/eden";
import { type Api, createApi } from "./api.ts";
import { openDatabase } from "./database.ts";
import { createTemporaryDirectory, git, initRepository, turnSandboxesOff } from "./test-repository.ts";

const ROOT = createTemporaryDirectory();
const DIRECTORY = initRepository(join(ROOT, "repository"));
afterAll(() => rmSync(ROOT, { recursive: true }));

let server: Api;
let workspaces: ReturnType<typeof treaty<Api>>["api"]["workspaces"];

beforeEach(() => {
  const db = openDatabase(":memory:");
  turnSandboxesOff(db);
  server = createApi(db);
  workspaces = treaty(server).api.workspaces;
});

// Every request is a second after the one before, so that the order never depends on the speed.
let now = Date.now();
function tick() {
  now += 1000;
  setSystemTime(now);
}
afterAll(() => void setSystemTime());

async function add(name: string, directory = DIRECTORY) {
  tick();
  return workspaces.post({ name, directory });
}

async function names() {
  const { data } = await workspaces.get();
  return data?.map(({ name }) => name);
}

test("an added workspace is in the list", async () => {
  expect((await workspaces.get()).data).toEqual([]);
  expect((await add("one")).data).toEqual({ name: "one", directory: DIRECTORY });
  expect((await workspaces.get()).data).toEqual([{ name: "one", directory: DIRECTORY }]);
});

test("the last opened workspace comes first", async () => {
  for (const name of ["one", "two", "three"]) await add(name, initRepository(join(ROOT, name)));
  expect(await names()).toEqual(["three", "two", "one"]);

  tick();
  const { data } = await workspaces({ name: "one" }).open.post();
  expect(data).toEqual({
    name: "one",
    directory: join(ROOT, "one"),
    sessions: [{ id: 1, name: "main", worktree: join(ROOT, "one"), connected: 0 }],
  });
  expect(await names()).toEqual(["one", "three", "two"]);
});

test.each(["a", "7", "My-Project_2", "ifconfig.live", "a~b", "a".repeat(64)])(
  "%s is a valid name, which a URL does not encode",
  async (name) => {
    expect((await add(name)).data?.name).toBe(name);
    expect(new URL(name, "http://localhost").pathname).toBe(`/${name}`);
  },
);

test.each(["", " ", "a b", "a/b", "a%20b", "a?b", "a#b", "é", "a\n", ".", "..", "-a", "api", "a".repeat(65)])(
  "%j is not a valid name",
  async (name) => {
    const { error } = await add(name);
    expect(error?.status).toBe(400);
    expect(error?.value).toMatchObject({ field: "name" });
    expect(await names()).toEqual([]);
  },
);

test("two workspaces cannot have the same name", async () => {
  await add("one");
  const { error } = await add("one", initRepository(join(ROOT, "other")));
  expect(error?.status).toBe(409);
  expect(error?.value).toMatchObject({ field: "name" });
  expect((await workspaces.get()).data).toEqual([{ name: "one", directory: DIRECTORY }]);
});

test.each(["", "src", "./src", "~nobody", "~/nope", join(ROOT, "nope"), import.meta.path, "/\0"])(
  "%j is not a valid directory",
  async (directory) => {
    const { error } = await add("one", directory);
    expect(error?.status).toBe(400);
    expect(error?.value).toMatchObject({ field: "directory" });
    expect(await names()).toEqual([]);
  },
);

test("~ is the home directory", async () => {
  const fromHome = relative(homedir(), DIRECTORY);
  expect((await add("one", `~/${fromHome}`)).data?.directory).toBe(DIRECTORY);
});

test("the path of a directory is saved in its shortest form", async () => {
  expect((await add("one", `${DIRECTORY}/../repository/`)).data?.directory).toBe(DIRECTORY);
});

test("a directory needs a Git repository of its own, with a commit on the main branch", async () => {
  const directory = join(ROOT, "new");
  const errorOf = async (path: string) => (await add("one", path)).error?.value;
  const noRepository = {
    field: "directory" as const,
    error: "This directory is not the root of a Git repository",
  };
  mkdirSync(directory);
  expect(await errorOf(directory)).toEqual(noRepository);

  git(directory, "init", "--initial-branch=main");
  expect(await errorOf(directory)).toEqual({
    field: "directory",
    error: "The Git repository has no commits on its main branch",
  });
  git(directory, "commit", "--allow-empty", "--message=First");

  mkdirSync(join(directory, "child"));
  expect(await errorOf(join(directory, "child"))).toEqual(noRepository);
  expect(await names()).toEqual([]);
  expect((await add("one", directory)).data).toEqual({ name: "one", directory });
});

test("a worktree and a link to a repository can be workspaces too", async () => {
  git(DIRECTORY, "worktree", "add", "-b", "linked", join(ROOT, "worktree"));
  symlinkSync(DIRECTORY, join(ROOT, "link"));
  for (const name of ["worktree", "link"]) {
    expect((await add(name, join(ROOT, name))).data).toEqual({ name, directory: join(ROOT, name) });
    await workspaces({ name }).delete();
  }
});

test("two workspaces cannot have the same repository, whichever of its worktrees they are for", async () => {
  const directory = initRepository(join(ROOT, "shared"));
  git(directory, "worktree", "add", "-b", "linked", join(ROOT, "shared-worktree"));
  symlinkSync(directory, join(ROOT, "shared-link"));
  git(ROOT, "clone", directory, join(ROOT, "shared-clone"));
  const paths = ["shared", "shared-worktree", "shared-link"].map((name) => join(ROOT, name));
  await add("other");
  for (const first of paths) {
    await add("one", first);
    for (const second of paths) {
      const { error } = await add("two", second);
      expect(error?.status).toBe(409);
      expect(error?.value).toEqual({
        field: "directory",
        error: "The workspace one already has this repository",
      });
    }
    expect(await names()).toEqual(["one", "other"]);
    await workspaces({ name: "one" }).delete();
  }

  // Also when they are added at the same time.
  const results = await Promise.all(paths.map((path, i) => add(`same-${i}`, path)));
  expect(results.map(({ status }) => status).sort()).toEqual([200, 409, 409]);
  // A clone is a repository of its own.
  expect((await add("clone", join(ROOT, "shared-clone"))).status).toBe(200);
});

test("a workspace whose directory is gone is not in the way of another", async () => {
  await add("one", initRepository(join(ROOT, "moved")));
  renameSync(join(ROOT, "moved"), join(ROOT, "moved-here"));
  expect((await add("two", join(ROOT, "moved-here"))).status).toBe(200);
});

test("the branches of a workspace have the newest commit first, and their worktrees", async () => {
  const directory = initRepository(join(ROOT, "branches"));
  git(directory, "branch", "old");
  const worktree = join(ROOT, "branches-new");
  git(directory, "worktree", "add", "-b", "feature/new", worktree);
  process.env.GIT_COMMITTER_DATE = "2099-01-01T00:00:00Z";
  git(worktree, "commit", "--allow-empty", "--message=Later");
  delete process.env.GIT_COMMITTER_DATE;
  await add("one", directory);
  const list = async () => (await workspaces({ name: "one" }).branches.get()).data;
  expect(await list()).toEqual([
    { name: "feature/new", worktree },
    { name: "main", worktree: directory },
    { name: "old", worktree: null },
  ]);

  // Git still has it in its list.
  rmSync(worktree, { recursive: true });
  expect(await list()).toContainEqual({ name: "feature/new", worktree: null });
});

test("a workspace whose repository is gone does not open, and says why", async () => {
  const directory = initRepository(join(ROOT, "gone"));
  await add("one", directory);
  await add("two");
  rmSync(directory, { recursive: true });
  const workspace = workspaces({ name: "one" });
  for (const { error } of [await workspace.open.post(), await workspace.branches.get()]) {
    expect(error?.status).toBe(409);
    expect(error?.value).toEqual({ error: "The server cannot find this directory" });
  }
  // It also does not count as opened.
  expect(await names()).toEqual(["two", "one"]);
});

test("a deleted workspace is gone, and its name and repository can be used again", async () => {
  await add("one");
  await add("two", initRepository(join(ROOT, "two")));
  expect((await workspaces({ name: "one" }).delete()).status).toBe(200);
  expect(await names()).toEqual(["two"]);
  expect((await add("one")).status).toBe(200);
});

test("a workspace that does not exist can be neither opened nor deleted", async () => {
  expect((await workspaces({ name: "nope" }).open.post()).status).toBe(404);
  expect((await workspaces({ name: "nope" }).delete()).status).toBe(404);
  expect((await workspaces({ name: "nope" }).branches.get()).status).toBe(404);
});
