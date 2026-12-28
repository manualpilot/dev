import type { Database } from "bun:sqlite";
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { treaty } from "@elysiajs/eden";
import { HocuspocusProvider } from "@hocuspocus/provider";
import type { Api } from "./api.ts";
import { openDatabase } from "./database.ts";
import type { FileDocumentName, SessionStatus } from "./documents.ts";
import { FILE_TEXT } from "./file-text.ts";
import { OPEN_DIRECTORIES } from "./open-directories.ts";
import type { FileStatus } from "./shared-file.ts";
import { createOpenApp } from "./test-app.ts";
import { createTemporaryDirectory } from "./test-repository.ts";

let db: Database;
let app: ReturnType<typeof createOpenApp>;
let providers: HocuspocusProvider[];

beforeEach(() => {
  db = openDatabase(":memory:");
  app = createOpenApp(db);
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

/** Puts together what a browser that has a session open gets to know about it. */
function collectStatus(provider: HocuspocusProvider) {
  let status: Partial<SessionStatus> = {};
  provider.on("stateless", ({ payload }: { payload: string }) => {
    status = { ...status, ...JSON.parse(payload) };
  });
  return { files: () => status.files, unsaved: () => status.unsaved };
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
  app = createOpenApp(db);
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
  app = createOpenApp(db);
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
    const { files } = collectStatus(provider);
    return { provider, paths: () => files()?.flatMap(({ path, children }) => [path, ...(children ?? [])]) };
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
  const [src, a] = [
    { name: "src", path: "src/" },
    { name: "a", path: "a" },
  ];
  expect(JSON.parse(messages[0] ?? "")).toEqual({
    files: [src, a],
    unsaved: [],
    forwards: [],
    programs: {},
    shell: expect.any(String),
  });

  // A directory that opens in one browser is open in all of them.
  writeFileSync(join(worktree, "src/b"), "");
  one.provider.document.getMap(OPEN_DIRECTORIES).set("src/", true);
  const openSrc = { ...src, children: [{ name: "b", path: "src/b" }] };
  await until(() => isDeepStrictEqual(JSON.parse(messages.at(-1) ?? ""), { files: [openSrc, a] }));
  rmSync(worktree, { recursive: true });
  await until(() => messages.at(-1) === '{"files":null}');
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
  async function openFile(name: FileDocumentName = "session-1/src/a, b?.ts") {
    const statuses: FileStatus[] = [];
    let isRefused = false;
    const provider: HocuspocusProvider = new HocuspocusProvider({
      url: url(),
      name,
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
    app = createOpenApp(db);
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

  const files = () => treaty<Api>(`localhost:${app.server?.port}`).api.files;

  test("can be new, but not in the place of another, or outside of the worktree", async () => {
    expect((await files().post({ name: "session-1/new, b?" })).status).toBe(200);
    expect(readFileSync(join(worktree, "new, b?"), "utf8")).toBe("");
    for (const name of ["src", "src/a, b?.ts", "nope/a", "../a", ".git", "", "a\0"]) {
      expect((await files().post({ name: `session-1/${name}` })).status).toBe(409);
    }
    for (const name of ["session-2/a", "session-1", "layout"]) {
      expect((await files().post({ name })).status).toBe(409);
    }
    expect(readFileSync(file, "utf8")).toBe("one\n");
  });

  test("starts empty when there was another one with its name before", async () => {
    const { provider, text } = await openFile();
    text.insert(0, "zero\n");
    await hasDisk("zero\none\n");
    provider.destroy();
    await until(() => db.query("SELECT * FROM files WHERE disk_state IS NULL").all().length === 1);
    rmSync(file);
    expect((await files().post({ name: "session-1/src/a, b?.ts" })).status).toBe(200);
    expect(db.query("SELECT * FROM files").all()).toEqual([]);
    expect((await openFile()).text.toString()).toBe("");
  });

  test("moves with its document, and with what was just typed", async () => {
    const { provider, text, statuses } = await openFile();
    text.insert(0, "zero\n");
    await until(() => !provider.hasUnsyncedChanges);
    const to = "session-1/src/b.ts";
    expect((await files().move.post({ name: "session-1/src/a, b?.ts", to })).status).toBe(200);
    expect(existsSync(file)).toBe(false);
    file = join(worktree, "src/b.ts");
    expect(readFileSync(file, "utf8")).toBe("zero\none\n");

    // It is the same document, so a browser can go on with the one that it has.
    const moved = await openFile(to);
    expect(moved.statuses.at(-1)?.id).toBe(statuses.at(-1)?.id ?? "");
    expect(moved.text.toString()).toBe("zero\none\n");
    moved.text.insert(0, "first\n");
    await hasDisk("first\nzero\none\n");
    expect(statuses.at(-1)).not.toHaveProperty("error");
  });

  test("does not move to where there is another, or out of the worktree", async () => {
    writeFileSync(join(worktree, "other"), "other");
    const name = "session-1/src/a, b?.ts";
    for (const to of ["other", "src", "nope/a", "../a", ".git/a"]) {
      expect((await files().move.post({ name, to: `session-1/${to}` })).status).toBe(409);
    }
    expect((await files().move.post({ name, to: "session-2/a" })).status).toBe(409);
    expect((await files().move.post({ name: "session-1/nope", to: "session-1/a" })).status).toBe(409);
    expect(readFileSync(file, "utf8")).toBe("one\n");
    expect(readFileSync(join(worktree, "other"), "utf8")).toBe("other");
  });

  test("does not mix with a document that someone still has for its new place", async () => {
    writeFileSync(join(worktree, "other"), "other");
    const other = await openFile("session-1/other");
    rmSync(join(worktree, "other"));
    await until(() => "error" in (other.statuses.at(-1) ?? {}));
    const { statuses } = await openFile();
    const move = await files().move.post({ name: "session-1/src/a, b?.ts", to: "session-1/other" });
    expect(move.status).toBe(200);
    await other.hasText("one\n");
    expect(other.statuses.at(-1)?.id).not.toBe(statuses.at(-1)?.id ?? "");
  });

  test("only one of two gets to a place that both move to at the same time", async () => {
    for (const name of ["one", "two"]) writeFileSync(join(worktree, name), name);
    const moves = ["one", "two"].map((name) =>
      files().move.post({ name: `session-1/${name}`, to: "session-1/both" }),
    );
    const statuses = (await Promise.all(moves)).map(({ status }) => status);
    expect(statuses.sort()).toEqual([200, 409]);
    expect(readdirSync(worktree)).toHaveLength(3);
  });

  test("moves with its directory, with its document and with what was just typed", async () => {
    mkdirSync(join(worktree, "src/web"));
    // The start of its name is the same as that of the directory.
    for (const path of ["src/web/b", "src2"]) writeFileSync(join(worktree, path), path);
    const [one, two] = [await openFile(), await openFile("session-1/src/web/b")];
    const other = await openFile("session-1/src2");
    for (const { text, provider } of [one, two]) {
      text.insert(0, "new ");
      await until(() => !provider.hasUnsyncedChanges);
    }
    expect((await files().move.post({ name: "session-1/src", to: "session-1/lib_%" })).status).toBe(200);
    expect(readdirSync(worktree).sort()).toEqual(["lib_%", "src2"]);
    expect(readFileSync(join(worktree, "lib_%/a, b?.ts"), "utf8")).toBe("new one\n");
    expect(readFileSync(join(worktree, "lib_%/web/b"), "utf8")).toBe("new src/web/b");

    for (const [name, { statuses }] of [
      ["session-1/lib_%/a, b?.ts", one],
      ["session-1/lib_%/web/b", two],
      ["session-1/src2", other],
    ] as const) {
      expect((await openFile(name)).statuses.at(-1)?.id).toBe(statuses.at(-1)?.id ?? "");
    }
    const paths = db.query("SELECT path FROM files ORDER BY path").values().flat();
    expect(paths).toEqual(["lib_%/a, b?.ts", "lib_%/web/b", "src2"]);

    // It is just as good at going back.
    expect((await files().move.post({ name: "session-1/lib_%", to: "session-1/src" })).status).toBe(200);
    expect(readFileSync(file, "utf8")).toBe("new one\n");
  });

  test("does not move into itself, or in the place of another, as a directory", async () => {
    mkdirSync(join(worktree, "src/web"));
    mkdirSync(join(worktree, "empty"));
    const move = (to: string) => files().move.post({ name: "session-1/src", to: `session-1/${to}` });
    for (const to of ["src/src", "src/web/src", "src"]) expect((await move(to)).status).toBe(409);
    // The system itself would allow this.
    const { error } = await move("empty");
    expect(error?.value).toEqual({ error: "There is already something with the name 'empty'" });
    expect(readFileSync(file, "utf8")).toBe("one\n");
  });

  test("has nothing of one that was in its place before, when it moves there with its directory", async () => {
    const { provider, text } = await openFile();
    text.insert(0, "old ");
    await hasDisk("old one\n");
    provider.destroy();
    await until(() => db.query("SELECT * FROM files WHERE disk_state IS NULL").all().length === 1);
    renameSync(join(worktree, "src"), join(worktree, "away"));
    writeFileSync(join(worktree, "away/a, b?.ts"), "another");
    expect((await files().move.post({ name: "session-1/away", to: "session-1/src" })).status).toBe(200);
    expect(db.query("SELECT * FROM files").all()).toEqual([]);
    expect((await openFile()).text.toString()).toBe("another");
  });

  test("can be copied, with what was just typed, and as a document of its own", async () => {
    const { provider, text, statuses } = await openFile();
    text.insert(0, "zero\n");
    await until(() => !provider.hasUnsyncedChanges);
    const name = "session-1/src/a, b?.ts";
    const { data } = await files().copy.post({ name, to: "session-1/b.ts" });
    expect(data).toEqual({ name, to: "session-1/b.ts" });
    expect(readFileSync(join(worktree, "b.ts"), "utf8")).toBe("zero\none\n");

    const copied = await openFile("session-1/b.ts");
    expect(copied.statuses.at(-1)?.id).not.toBe(statuses.at(-1)?.id ?? "");
    copied.text.insert(0, "copy\n");
    await until(() => readFileSync(join(worktree, "b.ts"), "utf8") === "copy\nzero\none\n");
    expect(readFileSync(file, "utf8")).toBe("zero\none\n");
    text.insert(0, "first\n");
    await hasDisk("first\nzero\none\n");
  });

  test("gets a name of its own when it is copied to where there is something already", async () => {
    for (const name of [".env", "v1.d.ts"]) writeFileSync(join(worktree, name), name);
    mkdirSync(join(worktree, "v1.2"));
    const copy = async (name: string, to = name) => {
      const { data } = await files().copy.post({ name: `session-1/${name}`, to: `session-1/${to}` });
      return data?.to.replace("session-1/", "");
    };
    expect(await copy("src/a, b?.ts")).toBe("src/a, b? copy.ts");
    expect(await copy("src/a, b?.ts")).toBe("src/a, b? copy 2.ts");
    expect(await copy("src/a, b? copy.ts")).toBe("src/a, b? copy 3.ts");
    expect(await copy(".env")).toBe(".env copy");
    expect(await copy("v1.d.ts")).toBe("v1.d copy.ts");
    expect(await copy("v1.2")).toBe("v1.2 copy");
    // Nothing goes into a directory that has the name of the copy.
    expect(await copy(".env", "v1.2")).toBe("v1 copy.2");
    expect(readdirSync(join(worktree, "v1.2"))).toEqual([]);
    expect(await Promise.all([copy("src"), copy("src")])).toEqual(["src copy", "src copy 2"]);
  });

  test("can be copied with its directory, which keeps links and who can use what", async () => {
    mkdirSync(join(worktree, "src/web"));
    writeFileSync(join(worktree, "src/web/run"), "run");
    // Unlike the mode of a new file, this does not depend on the umask.
    chmodSync(join(worktree, "src/web/run"), 0o755);
    symlinkSync("web", join(worktree, "src/link"));
    symlinkSync("nowhere", join(worktree, "src/dangling"));
    expect((await files().copy.post({ name: "session-1/src", to: "session-1/lib" })).status).toBe(200);
    expect(readFileSync(join(worktree, "lib/a, b?.ts"), "utf8")).toBe("one\n");
    expect(statSync(join(worktree, "lib/web/run")).mode & 0o777).toBe(0o755);
    expect(readlinkSync(join(worktree, "lib/link"))).toBe("web");
    expect(readlinkSync(join(worktree, "lib/dangling"))).toBe("nowhere");
    expect(readdirSync(join(worktree, "src")).sort()).toEqual(readdirSync(join(worktree, "lib")).sort());
  });

  test("is not copied out of the worktree, or to a directory that is not there or that it is in", async () => {
    const name = "session-1/src/a, b?.ts";
    for (const to of ["session-1/nope/a", "session-1/../a", "session-1/.git/a", "session-2/a", "session-1"]) {
      expect((await files().copy.post({ name, to })).status).toBe(409);
    }
    for (const missing of ["session-1/nope", "session-1/../a", "session-1/", "session-1"]) {
      expect((await files().copy.post({ name: missing, to: "session-1/b" })).status).toBe(409);
    }
    expect((await files().copy.post({ name: "session-1/src", to: "session-1/src/src" })).status).toBe(409);
    expect(readdirSync(worktree)).toEqual(["src"]);
    expect(readdirSync(join(worktree, "src"))).toEqual(["a, b?.ts"]);
  });

  test("can be deleted while it is open, and nothing brings it back", async () => {
    const { provider, text } = await openFile();
    text.insert(0, "zero\n");
    await until(() => !provider.hasUnsyncedChanges);
    expect((await files().delete({ name: "session-1/src/a, b?.ts" })).status).toBe(200);
    expect(existsSync(file)).toBe(false);
    text.insert(0, "late\n");
    await until(() => !provider.hasUnsyncedChanges);
    provider.sendStateless("save");
    provider.destroy();
    await Bun.sleep(700);
    expect(existsSync(file)).toBe(false);
    expect(db.query("SELECT * FROM files").all()).toEqual([]);

    // Another one with its name has nothing to do with it.
    expect((await files().post({ name: "session-1/src/a, b?.ts" })).status).toBe(200);
    expect((await openFile()).text.toString()).toBe("");
  });

  test("goes with its directory when that is deleted, and what a link leads to does not", async () => {
    const outside = createTemporaryDirectory();
    writeFileSync(join(outside, "kept"), "");
    symlinkSync(outside, join(worktree, "src/link"));
    symlinkSync(outside, join(worktree, "link"));
    writeFileSync(join(worktree, "src2"), "");
    await openFile();
    expect((await files().delete({ name: "session-1/src" })).status).toBe(200);
    expect((await files().delete({ name: "session-1/link" })).status).toBe(200);
    expect(readdirSync(worktree)).toEqual(["src2"]);
    expect(readdirSync(outside)).toEqual(["kept"]);
    expect(db.query("SELECT * FROM files").all()).toEqual([]);
    // Another window can have been first.
    expect((await files().delete({ name: "session-1/src" })).status).toBe(200);
    rmSync(outside, { recursive: true });
  });

  test("cannot be deleted outside of the worktree, nor can that itself", async () => {
    mkdirSync(join(worktree, ".git"));
    for (const path of ["", "/", ".", "..", "../", "src/..", ".git", ".git/", "src/../../a"]) {
      expect((await files().delete({ name: `session-1/${path}` })).status).toBe(409);
    }
    for (const name of ["session-1", "session-2/src", "layout", ""]) {
      expect((await files().delete({ name })).status).toBe(409);
    }
    expect(readdirSync(worktree).sort()).toEqual([".git", "src"]);
    expect(readFileSync(file, "utf8")).toBe("one\n");
  });

  test("shows as unsaved in every browser with the session open, until it is saved", async () => {
    const one = collectStatus((await open("session-1")).provider);
    const { text } = await openFile();
    text.insert(0, "zero\n");
    await until(() => isDeepStrictEqual(one.unsaved(), ["src/a, b?.ts"]));
    expect(readFileSync(file, "utf8")).toBe("one\n");
    expect((await files().save.post({ name: "session-1/src/a, b?.ts" })).status).toBe(200);
    expect(readFileSync(file, "utf8")).toBe("zero\none\n");
    await until(() => isDeepStrictEqual(one.unsaved(), []));
  });

  test.skipIf(process.getuid?.() === 0)("stays unsaved while it cannot be saved, also closed", async () => {
    const save = () => files().save.post({ name: "session-1/src/a, b?.ts" });
    const one = collectStatus((await open("session-1")).provider);
    const { provider, text } = await openFile();
    chmodSync(file, 0o444);
    text.insert(0, "zero\n");
    await until(() => !provider.hasUnsyncedChanges);
    expect((await save()).status).toBe(409);
    provider.destroy();
    await Bun.sleep(100);
    expect(one.unsaved()).toEqual(["src/a, b?.ts"]);
    expect((await save()).status).toBe(409);
    // Also in another place.
    for (const [from, to] of [
      ["src", "lib"],
      ["lib", "src"],
    ]) {
      const move = await files().move.post({ name: `session-1/${from}`, to: `session-1/${to}` });
      expect(move.status).toBe(200);
      await until(() => isDeepStrictEqual(one.unsaved(), [`${to}/a, b?.ts`]));
    }
    chmodSync(file, 0o644);
    expect((await save()).status).toBe(200);
    expect(readFileSync(file, "utf8")).toBe("zero\none\n");
    await until(() => isDeepStrictEqual(one.unsaved(), []));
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
