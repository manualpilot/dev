import type { Database } from "bun:sqlite";
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, relative } from "node:path";
import { treaty } from "@elysiajs/eden";
import { HocuspocusProvider } from "@hocuspocus/provider";
import { type Api, createApi } from "./api.ts";
import { openDatabase } from "./database.ts";
import { createTemporaryDirectory, git, initRepository } from "./test-repository.ts";

let root: string;
/** Where worktrees go by default. */
let trees: string;
let db: Database;
let server: Api;
let workspaces: ReturnType<typeof treaty<Api>>["api"]["workspaces"];

beforeEach(async () => {
  root = createTemporaryDirectory();
  trees = join(root, "trees");
  db = openDatabase(":memory:");
  server = createApi(db);
  const { api } = treaty(server);
  await api.preferences["git.defaultWorktreePath"].put({ value: trees });
  workspaces = api.workspaces;
  for (const name of ["one", "two"]) {
    await workspaces.post({ name, directory: initRepository(join(root, name)) });
  }
});

afterEach(() => rmSync(root, { recursive: true }));

/** The window that makes the requests. */
const ME = { query: { window: "me" } };

async function open(name: string) {
  return (await workspaces({ name }).open.post()).data?.sessions.map((session) => session.name);
}

async function names(name: string) {
  return (await workspaces({ name }).sessions.get()).data?.map((session) => session.name);
}

function post(workspace: string, branch: string, worktree?: string) {
  return workspaces({ name: workspace }).sessions.post({ branch, worktree });
}

/** Adds a session for a branch, which is made if it is not there already. */
async function add(workspace: string, branch: string, worktree?: string) {
  const { data, error } = await post(workspace, branch, worktree);
  if (!data) throw new Error(`the session was not added: ${JSON.stringify(error?.value)}`);
  return data;
}

/** Finds the branches of a repository, by name. */
function branches(name: string) {
  return git(join(root, name), "for-each-ref", "--format=%(refname:lstrip=2)", "refs/heads").split("\n");
}

describe("the first session of a workspace", () => {
  test("is there once it is opened, and no other after that", async () => {
    expect(db.query("SELECT * FROM sessions").all()).toEqual([]);
    expect(await open("one")).toEqual(["main"]);
    expect(await open("one")).toEqual(["main"]);
    await add("one", "a");
    expect(await open("one")).toEqual(["main", "a"]);
    expect(await open("two")).toEqual(["main"]);
  });

  test("is only added once when windows open the workspace at the same time", async () => {
    expect(await Promise.all([open("one"), open("one"), open("one")])).toEqual([
      ["main"],
      ["main"],
      ["main"],
    ]);
  });

  test("is for the directory of the workspace if that is on the main branch", async () => {
    const { data } = await workspaces({ name: "one" }).open.post();
    expect(data?.sessions[0].worktree).toBe(join(root, "one"));
    expect(existsSync(trees)).toBe(false);
  });

  test("gets a worktree if the directory of the workspace is on another branch", async () => {
    git(join(root, "one"), "switch", "--create", "other");
    const { data } = await workspaces({ name: "one" }).open.post();
    expect(data?.sessions[0]).toMatchObject({ name: "main", worktree: join(trees, "one-main") });
    expect(git(join(trees, "one-main"), "branch", "--show-current")).toBe("main");
  });

  test("has the main branch of the remote, or else the usual one, or else the current one", async () => {
    const expectMain = async (workspace: string, prepare: (directory: string) => void, expected: string) => {
      const directory = initRepository(join(root, workspace), "trunk");
      prepare(directory);
      await workspaces.post({ name: workspace, directory });
      expect(await open(workspace)).toEqual([expected]);
    };
    await expectMain("current", () => {}, "trunk");
    await expectMain("usual", (directory) => git(directory, "branch", "master"), "master");
    await expectMain(
      "remote",
      (directory) => {
        git(directory, "branch", "main");
        git(directory, "branch", "develop");
        git(directory, "update-ref", "refs/remotes/origin/develop", "HEAD");
        git(directory, "symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/develop");
      },
      "develop",
    );
  });

  test("is not added if there is no place for its worktree, and the workspace says so", async () => {
    git(join(root, "one"), "switch", "--create", "other");
    mkdirSync(join(trees, "one-main/something"), { recursive: true });
    const { error } = await workspaces({ name: "one" }).open.post();
    expect(error?.status).toBe(409);
    expect(error?.value).toEqual({ error: `'${join(trees, "one-main")}' is not empty` });
    // The next one does not wait for it.
    rmSync(join(trees, "one-main"), { recursive: true });
    expect(await open("one")).toEqual(["main"]);
  });
});

describe("a session for a new branch", () => {
  test("has the name of the branch, and a worktree in the default place", async () => {
    expect(await add("one", " feature/a ")).toEqual({
      id: 1,
      name: "feature/a",
      worktree: join(trees, "one-feature-a"),
      connected: 0,
    });
    expect(git(join(trees, "one-feature-a"), "branch", "--show-current")).toBe("feature/a");
    expect(branches("two")).toEqual(["main"]);
  });

  test("starts from the main branch, whatever the directory of the workspace is on", async () => {
    const directory = join(root, "one");
    git(directory, "switch", "--create", "other");
    git(directory, "commit", "--allow-empty", "--message=Second");
    await add("one", "a");
    expect(git(directory, "rev-parse", "a")).toBe(git(directory, "rev-parse", "main"));
  });

  test("can have its worktree in another place, also in the home directory", async () => {
    expect((await add("one", "a", join(root, "deep/er/../a/"))).worktree).toBe(join(root, "deep/a"));
    const path = join(root, "b");
    expect((await add("one", "b", `~/${relative(homedir(), path)}`)).worktree).toBe(path);
    expect(git(path, "branch", "--show-current")).toBe("b");
    expect(existsSync(trees)).toBe(false);
  });

  test.each([
    ["", "Enter a branch"],
    ["  ", "Enter a branch"],
    ["a b", "'a b' is not a valid branch name"],
    ["-d", "'-d' is not a valid branch name"],
    ["a..b", "'a..b' is not a valid branch name"],
  ])("cannot be called %j", async (branch, message) => {
    const { error } = await post("one", branch);
    expect(error?.value).toEqual({ field: "branch", error: message });
    expect(await names("one")).toBeUndefined();
    expect(branches("one")).toEqual(["main"]);
    expect(existsSync(trees)).toBe(false);
  });

  test.each(["", "trees", "~nobody/a"])("cannot have its worktree at %j", async (path) => {
    const { error } = await post("one", "a", path);
    expect(error?.status).toBe(400);
    expect(error?.value).toMatchObject({ field: "worktree" });
    expect(branches("one")).toEqual(["main"]);
  });

  test("leaves no branch behind if its worktree cannot be made", async () => {
    writeFileSync(join(root, "file"), "");
    for (const path of [join(root, "file"), join(root, "file/a")]) {
      const { error } = await post("one", "a", path);
      expect(error?.status).toBe(409);
      expect(error?.value).toMatchObject({ field: "worktree" });
      expect(branches("one")).toEqual(["main"]);
    }
    expect(await names("one")).toBeUndefined();
    await add("one", "a");
  });

  test("can have its worktree in a directory that exists, but only if that is empty", async () => {
    const path = join(root, "there");
    mkdirSync(path);
    writeFileSync(join(path, ".file"), "");
    const { error } = await post("one", "a", `${path}/`);
    expect(error?.status).toBe(409);
    expect(error?.value).toEqual({ field: "worktree", error: `'${path}' is not empty` });
    expect(branches("one")).toEqual(["main"]);
    rmSync(join(path, ".file"));
    expect((await add("one", "a", path)).worktree).toBe(path);
  });

  test("is there even if a hook of the repository fails", async () => {
    const hook = "#!/bin/sh\necho 'something is missing' >&2\nexit 1\n";
    mkdirSync(join(root, "one/.git/hooks"), { recursive: true });
    writeFileSync(join(root, "one/.git/hooks/post-checkout"), hook, { mode: 0o755 });
    expect((await add("one", "a")).worktree).toBe(join(trees, "one-a"));
  });
});

describe("a session for an existing branch", () => {
  test("has the worktree that the branch has already, whatever other path is given", async () => {
    const worktree = join(root, "mine");
    git(join(root, "one"), "worktree", "add", "-b", "a", worktree);
    expect(await add("one", "a", join(root, "nope"))).toMatchObject({ name: "a", worktree });
    expect((await add("one", "main")).worktree).toBe(join(root, "one"));
    expect(existsSync(join(root, "nope"))).toBe(false);
  });

  test("is not added if the branch is open in another one, whatever that is called", async () => {
    const rejection = { field: "branch" as const, error: "This branch is already open in a session" };
    const results = await Promise.all([post("one", "a"), post("one", "a")]);
    expect(results.map(({ status }) => status)).toEqual([200, 409]);
    expect(results[1]?.error?.value).toEqual(rejection);
    const { id, worktree } = results[0]?.data ?? {};
    if (id === undefined || !worktree) throw new Error("the session was not added");
    await workspaces({ name: "one" }).sessions({ id }).patch({ name: "mine" });
    expect((await post("one", "a", join(root, "other"))).error?.value).toEqual(rejection);
    expect(existsSync(join(root, "other"))).toBe(false);

    // It is about the branch that the worktree has now.
    git(worktree, "switch", "--create", "b");
    expect((await post("one", "b")).error?.value).toEqual(rejection);
    expect((await add("one", "a", join(root, "other"))).worktree).toBe(join(root, "other"));
    expect(await names("one")).toEqual(["mine", "a"]);
  });

  test("is not added in the place of another one whose worktree is gone", async () => {
    const { worktree } = await add("one", "a");
    rmSync(worktree, { recursive: true });
    expect((await post("one", "a", join(root, "a"))).error?.value).toMatchObject({ field: "branch" });
    git(join(root, "one"), "worktree", "prune");
    expect((await post("one", "a")).error?.value).toEqual({
      field: "worktree",
      error: "This directory is already open in a session",
    });
    expect(await names("one")).toEqual(["a"]);
    expect(existsSync(worktree)).toBe(false);
  });

  test("gets a worktree if the branch has none, in the default place or another", async () => {
    for (const branch of ["a", "b"]) git(join(root, "one"), "branch", branch);
    expect((await add("one", "a")).worktree).toBe(join(trees, "one-a"));
    expect((await add("one", "b", join(root, "b"))).worktree).toBe(join(root, "b"));
    expect(git(join(root, "b"), "branch", "--show-current")).toBe("b");
  });

  test("gets a new worktree if the directory of the one before is gone", async () => {
    const directory = join(root, "one");
    for (const branch of ["a", "b"]) {
      git(directory, "worktree", "add", "-b", branch, join(trees, `one-${branch}`));
      rmSync(join(trees, `one-${branch}`), { recursive: true });
    }
    expect((await add("one", "a")).worktree).toBe(join(trees, "one-a"));
    expect((await add("one", "b", join(root, "b"))).worktree).toBe(join(root, "b"));
  });

  test("keeps the branch if its worktree cannot be made", async () => {
    git(join(root, "one"), "branch", "a");
    writeFileSync(join(root, "file"), "");
    for (const path of [join(root, "two"), join(root, "file")]) {
      expect((await post("one", "a", path)).error?.value).toMatchObject({ field: "worktree" });
      expect(branches("one")).toEqual(["a", "main"]);
    }
  });
});

test.each(["mine", "7", "b", "Fix the bug / 100% ü 🙂", "a".repeat(500)])(
  "a session can be renamed to %j, and stays in its place, on its branch",
  async (name) => {
    const { id, worktree } = await add("one", "a");
    await add("one", "b");
    const { data } = await workspaces({ name: "one" })
      .sessions({ id })
      .patch({ name: ` ${name} ` });
    expect(data).toEqual({ id, name, worktree, connected: 0 });
    expect(await names("one")).toEqual([name, "b"]);
    expect(git(worktree, "branch", "--show-current")).toBe("a");
  },
);

test("a closed session is gone, but its worktree and the other sessions are left", async () => {
  await add("one", "a");
  const second = await add("one", "b");
  await add("one", "c");
  const other = await add("two", "a");
  const close = async (workspace: string, id: number) =>
    (await workspaces({ name: workspace }).sessions({ id }).delete(null, ME)).data?.map(
      (session) => session.name,
    );
  expect(await close("one", second.id)).toEqual(["a", "c"]);
  // As when two windows close it.
  expect(await close("one", second.id)).toEqual(["a", "c"]);
  expect(await close("one", other.id)).toEqual(["a", "c"]);
  expect(await names("two")).toEqual(["a"]);
  expect((await add("one", "b")).worktree).toBe(second.worktree);
});

test("closing the last session of a workspace starts a new one, for the main branch", async () => {
  const { id } = await add("one", "a");
  const { data } = await workspaces({ name: "one" }).sessions({ id }).delete(null, ME);
  expect(data).toEqual([{ id: id + 1, name: "main", worktree: join(root, "one"), connected: 0 }]);
  expect(await names("one")).toEqual(["main"]);
});

test("a workspace that is opened while its last session closes gets only one new session", async () => {
  const { id } = await add("one", "a");
  const close = () => workspaces({ name: "one" }).sessions({ id }).delete(null, ME);
  await Promise.all([close(), open("one"), close(), open("one")]);
  expect(await names("one")).toEqual(["main"]);

  // Also when it had none.
  db.run("DELETE FROM sessions");
  await Promise.all([open("one"), close(), open("one")]);
  expect(await names("one")).toEqual(["main"]);
});

test("the last session of a workspace stays if there cannot be a new one", async () => {
  const { id } = await add("one", "a");
  rmSync(join(root, "one"), { recursive: true });
  const { error } = await workspaces({ name: "one" }).sessions({ id }).delete(null, ME);
  expect(error?.status).toBe(409);
  expect(error?.value).toEqual({ error: "The server cannot find this directory" });
  expect(await names("one")).toEqual(["a"]);
});

test("a session cannot be without a name", async () => {
  const { id } = await add("one", "a");
  for (const name of ["", "  "]) {
    expect((await workspaces({ name: "one" }).sessions({ id }).patch({ name })).status).toBe(400);
  }
  expect(await names("one")).toEqual(["a"]);
});

test("the sessions of a workspace are deleted along with it, and their ids are not used again", async () => {
  await add("two", "a");
  const { id } = await add("one", "b");
  await workspaces({ name: "one" }).delete();
  expect(db.query("SELECT name FROM sessions").values()).toEqual([["a"]]);
  await workspaces.post({ name: "one", directory: join(root, "one") });
  expect((await add("one", "c")).id).toBeGreaterThan(id);
});

test("a session that does not exist, or is in another workspace, is not found", async () => {
  const { id } = await add("one", "a");
  const nope = workspaces({ name: "nope" }).sessions;
  expect((await nope.get()).status).toBe(404);
  expect((await nope.post({ branch: "a" })).status).toBe(404);
  expect((await nope({ id }).patch({ name: "a" })).status).toBe(404);
  expect((await nope({ id }).delete(null, ME)).status).toBe(404);
  expect((await workspaces({ name: "two" }).sessions({ id }).patch({ name: "b" })).status).toBe(404);
  expect(
    (
      await workspaces({ name: "one" })
        .sessions({ id: id + 1 })
        .patch({ name: "b" })
    ).status,
  ).toBe(404);
  expect(await names("one")).toEqual(["a"]);
});

describe("while windows are open", () => {
  let providers: HocuspocusProvider[];
  let id: number;

  beforeEach(async () => {
    server.listen(0);
    providers = [];
    id = (await add("one", "a")).id;
  });

  afterEach(async () => {
    for (const provider of providers) provider.destroy();
    await server.stop(true);
  });

  async function until(check: () => boolean | Promise<boolean>) {
    const end = Date.now() + 3000;
    while (!(await check())) {
      if (Date.now() > end) throw new Error("it did not happen in time");
      await Bun.sleep(5);
    }
  }

  /** Opens a document as a window with this name would, and returns the messages that it gets. */
  async function connect(window: string, name = `session-${id}`) {
    const url = `ws://localhost:${server.server?.port}/api/documents?window=${window}`;
    const messages: string[] = [];
    const onStateless = ({ payload }: { payload: string }) => messages.push(payload);
    const provider = new HocuspocusProvider({ url, name, onStateless });
    providers.push(provider);
    await until(() => provider.isSynced);
    return { provider, messages };
  }

  const session = () => workspaces({ name: "one" }).sessions({ id });
  const counts = async () =>
    (await workspaces({ name: "one" }).sessions.get()).data?.map(({ connected }) => connected);

  test("the list has how many have each session open, each window only once", async () => {
    await add("one", "b");
    expect(await counts()).toEqual([0, 0]);
    const { provider } = await connect("a");
    await connect("b");
    await connect("b");
    await connect("b", `session-${id + 1}`);
    await connect("c", "layout");
    expect(await counts()).toEqual([2, 1]);
    provider.destroy();
    await until(async () => (await counts())?.[0] === 1);
  });

  test("all of them hear of every change to the sessions, and to who has them open", async () => {
    const { messages } = await connect("a", "layout");
    /** Expects a message because of something, and no more than that. */
    const expectMessage = async (cause: () => Promise<unknown>) => {
      // The ones from before can still be on their way.
      await Bun.sleep(50);
      messages.length = 0;
      await cause();
      await until(() => messages.length > 0);
      await Bun.sleep(50);
      expect(messages).toEqual(['{"sessions":"changed"}']);
    };
    const { provider } = await connect("b");
    await expectMessage(async () => provider.destroy());
    await expectMessage(() => connect("b"));
    await expectMessage(() => add("two", "a"));
    await expectMessage(() => session().patch({ name: "mine" }));
    await expectMessage(() => session().delete(null, { query: { ...ME.query, force: true } }));
  });

  test("a session closes when only the one that closes it has it open", async () => {
    await connect("me");
    expect((await session().delete(null, ME)).status).toBe(200);
  });

  test("a session that others have open only closes with force", async () => {
    for (const window of ["me", "a", "b"]) await connect(window);
    for (const force of [undefined, false]) {
      const { error } = await session().delete(null, { query: { ...ME.query, force } });
      expect(error?.status).toBe(409);
      expect(error?.value).toEqual({ others: 2, terminals: [], buffers: [], queries: [] });
    }
    expect(await names("one")).toEqual(["a"]);

    const { data } = await session().delete(null, { query: { ...ME.query, force: true } });
    expect(data).toEqual([{ id: id + 1, name: "main", worktree: join(root, "one"), connected: 0 }]);
  });
});
