import type { Database } from "bun:sqlite";
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { HocuspocusProvider } from "@hocuspocus/provider";
import { createApp } from "./app.ts";
import { openDatabase } from "./database.ts";
import { FILE_TEXT } from "./file-text.ts";
import type { Files } from "./files.ts";
import { OPEN_DIRECTORIES } from "./open-directories.ts";
import type { FileStatus } from "./shared-file.ts";
import { createTemporaryDirectory } from "./test-repository.ts";

let db: Database;
let app: ReturnType<typeof createApp>;
let providers: HocuspocusProvider[];

beforeEach(() => {
  db = openDatabase(":memory:");
  app = createApp(db);
  app.listen(0);
  providers = [];
});

afterEach(async () => {
  for (const provider of providers) provider.destroy();
  await app.stop(true);
});

function url() {
  return `ws://localhost:${app.server?.port}/api/documents`;
}

function connect(name = "layout") {
  const provider = new HocuspocusProvider({ url: url(), name });
  providers.push(provider);
  return provider;
}

/** Opens the document as another browser would, and returns the part of it that the tests use. */
async function open(name?: string) {
  const provider = connect(name);
  await until(() => provider.isSynced);
  return { provider, map: provider.document.getMap("test") };
}

async function until(check: () => boolean) {
  const end = Date.now() + 3000;
  while (!check()) {
    if (Date.now() > end) throw new Error("it did not happen in time");
    await Bun.sleep(5);
  }
}

function savedCount() {
  return db.query("SELECT * FROM documents").all().length;
}

test("a change in one browser gets to the others", async () => {
  const [one, two] = [await open(), await open()];
  one.map.set("a", 1);
  await until(() => two.map.get("a") === 1);
  two.map.set("a", 2);
  await until(() => one.map.get("a") === 2);
});

test("changes that two browsers make at the same time are merged", async () => {
  const [one, two] = [await open(), await open()];
  one.map.set("a", 1);
  two.map.set("b", 2);
  one.map.set("both", "one");
  two.map.set("both", "two");
  await until(() => [one, two].every(({ map }) => map.has("a") && map.has("b")));
  await until(() => one.map.get("both") === two.map.get("both"));
});

test("a document is saved while it is open, and is still there after a restart", async () => {
  const { map } = await open();
  expect(savedCount()).toBe(0);
  map.set("a", 1);
  await until(() => savedCount() === 1);

  await app.stop(true);
  for (const provider of providers) provider.destroy();
  app = createApp(db);
  app.listen(0);
  expect((await open()).map.toJSON()).toEqual({ a: 1 });
});

test("a document is saved when the last browser leaves", async () => {
  const { map, provider } = await open();
  map.set("a", 1);
  await until(() => !provider.hasUnsyncedChanges);
  provider.destroy();
  await until(() => savedCount() === 1);
  expect((await open()).map.toJSON()).toEqual({ a: 1 });
});

/** Adds a workspace with this many sessions. */
function addSessions(count: number) {
  db.run("INSERT INTO workspaces (id, name, directory, last_opened_at) VALUES (1, 'one', '/', 0)");
  const add = db.query("INSERT INTO sessions (workspace_id, name, worktree) VALUES (1, 'main', '/')");
  for (let i = 0; i < count; i++) add.run();
}

function savedSessions() {
  return db.query("SELECT id FROM sessions WHERE state IS NOT NULL").values();
}

test("every session has a document of its own, which is still there after a restart", async () => {
  addSessions(2);
  const [one, two] = [await open("session-1"), await open("session-2")];
  one.map.set("a", 1);
  await until(() => savedSessions().length === 1);
  expect(savedSessions()).toEqual([[1]]);
  expect(two.map.toJSON()).toEqual({});
  expect((await open()).map.toJSON()).toEqual({});

  await app.stop(true);
  for (const provider of providers) provider.destroy();
  app = createApp(db);
  app.listen(0);
  expect((await open("session-1")).map.toJSON()).toEqual({ a: 1 });
  expect((await open("session-2")).map.toJSON()).toEqual({});
});

test("every browser with a session open gets the files in its worktree, now and when they change", async () => {
  const worktree = createTemporaryDirectory();
  mkdirSync(join(worktree, "src"));
  db.run("INSERT INTO workspaces (id, name, directory, last_opened_at) VALUES (1, 'one', '/', 0)");
  db.query("INSERT INTO sessions (workspace_id, name, worktree) VALUES (1, 'main', $worktree)").run({
    worktree,
  });

  /** Opens the session in another browser, and returns what gives the paths at the top of the last list it got. */
  const openFiles = async () => {
    const { provider } = await open("session-1");
    let files: Files = null;
    provider.on("stateless", ({ payload }: { payload: string }) => {
      files = JSON.parse(payload);
    });
    return { provider, paths: () => files?.flatMap(({ path, children }) => [path, ...(children ?? [])]) };
  };
  const one = await openFiles();
  writeFileSync(join(worktree, "a"), "");
  await until(() => isDeepStrictEqual(one.paths(), ["src/", "a"]));

  // It is the server that sends these, as nothing changes now.
  const messages: string[] = [];
  const late = new HocuspocusProvider({
    url: url(),
    name: "session-1",
    onStateless: ({ payload }) => messages.push(payload),
  });
  providers.push(late);
  await until(() => messages.length > 0);
  expect(JSON.parse(messages[0] ?? "")).toEqual([
    { name: "src", path: "src/" },
    { name: "a", path: "a" },
  ]);

  // A directory that opens in one browser is open in all of them.
  writeFileSync(join(worktree, "src/b"), "");
  one.provider.document.getMap(OPEN_DIRECTORIES).set("src/", true);
  const src = { name: "src", path: "src/", children: [{ name: "b", path: "src/b" }] };
  await until(() => isDeepStrictEqual(JSON.parse(messages.at(-1) ?? ""), [src, { name: "a", path: "a" }]));
  rmSync(worktree, { recursive: true });
  await until(() => messages.at(-1) === "null");
});

describe("a file in the worktree of a session", () => {
  let worktree: string;
  let file: string;

  beforeEach(() => {
    worktree = createTemporaryDirectory();
    mkdirSync(join(worktree, "src"));
    file = join(worktree, "src/a, b?.ts");
    writeFileSync(file, "one\n");
    addSession();
  });

  afterEach(() => rmSync(worktree, { recursive: true }));

  function addSession() {
    db.run("INSERT INTO workspaces (id, name, directory, last_opened_at) VALUES (1, 'one', '/', 0)");
    db.query("INSERT INTO sessions (workspace_id, name, worktree) VALUES (1, 'main', $worktree)").run({
      worktree,
    });
  }

  /** Opens the file in another browser. */
  async function openFile() {
    const statuses: FileStatus[] = [];
    let isRefused = false;
    const provider: HocuspocusProvider = new HocuspocusProvider({
      url: url(),
      name: "session-1/src/a, b?.ts",
      delay: 50,
      minDelay: 50,
      token: () => statuses.at(-1)?.id ?? "",
      onStateless: ({ payload }) => statuses.push(JSON.parse(payload)),
      onAuthenticationFailed: () => {
        isRefused = true;
      },
    });
    providers.push(provider);
    await until(() => provider.isSynced && statuses.length > 0);
    const text = provider.document.getText(FILE_TEXT);
    return {
      provider,
      statuses,
      text,
      isRefused: () => isRefused,
      hasText: (expected: string) => until(() => text.toString() === expected),
    };
  }

  const hasDisk = (expected: string) => until(() => readFileSync(file, "utf8") === expected);

  /** Starts the server again in the same place, so that the browsers find it. */
  async function restart(whileDown: () => void) {
    const port = app.server?.port ?? 0;
    await app.stop(true);
    whileDown();
    app = createApp(db);
    app.listen(port);
  }

  test("has the same text in every browser and on the disk", async () => {
    const [one, two] = [await openFile(), await openFile()];
    expect(one.text.toString()).toBe("one\n");
    one.text.insert(0, "zero\n");
    await two.hasText("zero\none\n");
    await hasDisk("zero\none\n");
    writeFileSync(file, "zero\none\ntwo\n");
    for (const { hasText } of [one, two]) await hasText("zero\none\ntwo\n");
    // It has a table of its own.
    expect(savedCount()).toBe(0);
    expect(savedSessions()).toEqual([]);
  });

  test("is saved right away when a browser asks for that, or when the last one leaves", async () => {
    const { provider, text } = await openFile();
    text.insert(0, "a");
    provider.sendStateless("save");
    const start = Date.now();
    await hasDisk("aone\n");
    text.insert(0, "b");
    await until(() => !provider.hasUnsyncedChanges);
    provider.destroy();
    await hasDisk("baone\n");
    // It would take longer than this otherwise.
    expect(Date.now() - start).toBeLessThan(450);
  });

  test("goes on after a restart, with what everyone has changed while the server was away", async () => {
    const [one, two] = [await openFile(), await openFile()];
    one.text.insert(0, "zero\n");
    await two.hasText("zero\none\n");
    await hasDisk("zero\none\n");
    await restart(() => {
      one.text.insert(0, "first\n");
      two.text.insert(two.text.length, "last\n");
      writeFileSync(file, "zero\none, on the disk\n");
    });
    const all = "first\nzero\none, on the disk\nlast\n";
    for (const { hasText } of [one, two]) await hasText(all);
    await hasDisk(all);
    expect(one.isRefused()).toBe(false);
  });

  test("does not get the document that a browser has from another database", async () => {
    const { isRefused } = await openFile();
    await restart(() => {
      db = openDatabase(":memory:");
      addSession();
    });
    const other = await openFile();
    await until(isRefused);
    await Bun.sleep(100);
    expect(other.text.toString()).toBe("one\n");
    expect(readFileSync(file, "utf8")).toBe("one\n");
  });

  test("is no longer kept once its session is deleted, also while it is open", async () => {
    const { text } = await openFile();
    const count = () => db.query("SELECT * FROM files").all().length;
    expect(count()).toBe(1);
    db.run("DELETE FROM sessions");
    expect(count()).toBe(0);
    text.insert(0, "zero\n");
    await hasDisk("zero\none\n");
    writeFileSync(file, "two");
    await until(() => text.toString() === "two");
    expect(count()).toBe(0);
  });

  test("can be as large as one that shows", async () => {
    const [one, two] = [await openFile(), await openFile()];
    // With the line that is there already, this is the most.
    const added = "é".repeat(5 * 1024 * 1024 - 2);
    one.text.insert(0, added);
    await two.hasText(`${added}one\n`);
    await hasDisk(`${added}one\n`);
  });
});

test("the document of a session that is deleted while it is open does not come back", async () => {
  addSessions(1);
  const { map, provider } = await open("session-1");
  db.run("DELETE FROM workspaces");
  map.set("a", 1);
  await until(() => !provider.hasUnsyncedChanges);
  // Longer than it takes to save a change.
  await Bun.sleep(400);
  expect(db.query("SELECT * FROM sessions").all()).toEqual([]);
  expect(savedCount()).toBe(0);
});

test.each([
  "nope",
  "session-2",
  "session-01",
  "session-",
  "session-1x",
  "session-2/a",
  "session-1/",
  "session-1//etc/passwd",
  "session-1/../a",
  "session-1/a/../../b",
  "session-1/./a",
  "session-1/.git/config",
])("there is no document %j", async (name) => {
  addSessions(1);
  const provider = connect(name);
  let failed = false;
  provider.on("authenticationFailed", () => {
    failed = true;
  });
  await until(() => failed);
  expect(provider.isSynced).toBe(false);
  expect(savedCount()).toBe(0);
});

test("only pages of the server itself can connect", async () => {
  const connects = (origin: string) =>
    new Promise<boolean>((resolve) => {
      // Only Bun has this option, so the type for browsers does not.
      const socket = new WebSocket(url(), { headers: { origin } } as never);
      socket.onopen = () => {
        socket.close();
        resolve(true);
      };
      socket.onerror = () => resolve(false);
    });
  expect(await connects(`http://localhost:${app.server?.port}`)).toBe(true);
  expect(await connects("http://example.com")).toBe(false);
  expect(await connects("null")).toBe(false);
});
