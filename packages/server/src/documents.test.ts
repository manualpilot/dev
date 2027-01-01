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
import { Doc } from "yjs";
import type { Api } from "./api.ts";
import { readZip } from "./archive/test-zip.ts";
import { openDatabase } from "./database.ts";
import type { FileDocumentName, SessionStatus } from "./documents.ts";
import { FILE_TEXT } from "./file-text.ts";
import { OPEN_DIRECTORIES } from "./open-directories.ts";
import type { FileMessage, FileStatus } from "./shared-file.ts";
import { TABS } from "./tabs.ts";
import { createOpenApp } from "./test-app.ts";
import { createTemporaryDirectory, git, initRepository } from "./test-repository.ts";

process.env.SAVE_DELAY = "500";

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
  db.run(
    "INSERT INTO workspaces (id, name, directory, last_opened_at, sandbox) VALUES (1, 'one', '/', 0, 0)",
  );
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
  db.run(
    "INSERT INTO workspaces (id, name, directory, last_opened_at, sandbox) VALUES (1, 'one', '/', 0, 0)",
  );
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
    terminals: {},
    shell: expect.any(String),
    dataSources: [],
    languages: [],
    languageServers: [],
    sandbox: null,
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
    db.run(
      "INSERT INTO workspaces (id, name, directory, last_opened_at, sandbox) VALUES (1, 'one', '/', 0, 0)",
    );
    db.query("INSERT INTO sessions (workspace_id, name, worktree) VALUES (1, 'main', $worktree)").run({
      worktree,
    });
  }

  /** Opens the file in another browser. */
  async function openFile(name: FileDocumentName = "session-1/src/a, b?.ts") {
    const statuses: FileStatus[] = [];
    const committed: (string | null)[] = [];
    let isRefused = false;
    const provider: HocuspocusProvider = new HocuspocusProvider({
      url: url(),
      name,
      delay: 50,
      minDelay: 50,
      token: () => statuses.at(-1)?.id ?? "",
      onStateless: ({ payload }) => {
        const message: FileMessage = JSON.parse(payload);
        if ("committed" in message) committed.push(message.committed);
        else if (!("problems" in message)) statuses.push(message);
      },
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
      committed,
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

  test("comes with its text in the last commit, for every browser", async () => {
    const one = await openFile();
    await until(() => one.committed.length > 0);
    expect(one.committed).toEqual([null]);
    initRepository(worktree);
    git(worktree, "add", ".");
    git(worktree, "commit", "--message=Files");
    await until(() => one.committed.at(-1) === "one\n");
    one.text.insert(0, "zero\n");
    const two = await openFile();
    await until(() => two.committed.length > 0);
    expect(two.committed).toEqual(["one\n"]);
    expect(one.committed).toEqual([null, "one\n"]);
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

  /** Sends a file as a browser would, and returns the path that it has then. */
  async function upload(path: string, body: string | Blob | Uint8Array<ArrayBuffer>, size?: number) {
    const name = `session-1/${path}` as const;
    const query = { name, size: size ?? new Blob([body]).size };
    const { data } = await files().upload.post(undefined, { query, fetch: { body } });
    return data?.name.replace("session-1/", "");
  }

  test("can be uploaded, whatever is in it", async () => {
    // The type is that of what is in the file, and not for the server.
    const json = new File(["{"], "a.json", { type: "application/json" });
    expect(await upload("a.json", json)).toBe("a.json");
    expect(readFileSync(join(worktree, "a.json"), "utf8")).toBe("{");
    const bytes = crypto.getRandomValues(new Uint8Array(60_000));
    expect(await upload("src/a, b&c?\n%.bin", bytes)).toBe("src/a, b&c?\n%.bin");
    expect(new Uint8Array(readFileSync(join(worktree, "src/a, b&c?\n%.bin")))).toEqual(bytes);
    expect(await upload("empty", "")).toBe("empty");
    expect(readFileSync(join(worktree, "empty"), "utf8")).toBe("");
  });

  test("gets a name of its own when it is uploaded to where there is something already", async () => {
    symlinkSync("nowhere", join(worktree, "link"));
    expect(await upload("src/a, b?.ts", "two")).toBe("src/a, b? copy.ts");
    expect(await upload("src", "two")).toBe("src copy");
    expect(await upload("link", "two")).toBe("link copy");
    expect(readFileSync(file, "utf8")).toBe("one\n");
    const names = await Promise.all(["one", "two", "three"].map((text) => upload("new.ts", text)));
    expect(names.sort()).toEqual(["new copy 2.ts", "new copy.ts", "new.ts"]);
    expect(names.map((name) => readFileSync(join(worktree, name ?? ""), "utf8")).sort()).toEqual([
      "one",
      "three",
      "two",
    ]);
  });

  test("is not uploaded out of the worktree, or to a directory that is not there", async () => {
    mkdirSync(join(worktree, ".git"));
    for (const path of ["", "../a", "/a", "src/", ".git/a", "src/.git", "nope/a", "src/a, b?.ts/a"]) {
      expect(await upload(path, "two")).toBeUndefined();
    }
    const query = { name: "session-2/a", size: 0 };
    expect((await files().upload.post(undefined, { query })).status).toBe(409);
    expect(readdirSync(worktree).sort()).toEqual([".git", "src"]);
    expect(readdirSync(join(worktree, ".git"))).toEqual([]);
    expect(readdirSync(join(worktree, "src"))).toEqual(["a, b?.ts"]);
  });

  test("leaves nothing when the upload stops halfway, and has its name to itself until then", async () => {
    const stopping = new AbortController();
    const body = new ReadableStream({ start: (controller) => controller.enqueue(Buffer.from("half")) });
    const query = { name: "session-1/new", size: 8 };
    const sent = files().upload.post(undefined, { query, fetch: { body, signal: stopping.signal } });
    await until(() => existsSync(join(worktree, "new")));
    const { error } = await files().move.post({ name: "session-1/src", to: "session-1/new" });
    expect(error?.value).toEqual({ error: "There is already something with the name 'new'" });
    expect(await upload("new", "whole")).toBe("new copy");
    stopping.abort();
    expect((await sent).data).toBeNull();
    await until(() => !existsSync(join(worktree, "new")));
    // With less than there should be.
    expect(await upload("new", "half", 8)).toBeUndefined();
    expect(readdirSync(worktree).sort()).toEqual(["new copy", "src"]);
    expect(await upload("new", "whole")).toBe("new");
  });

  test("has nothing of one that was in its place before, when it is uploaded", async () => {
    const { provider, text } = await openFile();
    text.insert(0, "zero\n");
    await hasDisk("zero\none\n");
    provider.destroy();
    await until(() => db.query("SELECT 1 FROM files WHERE disk_state IS NULL").all().length === 1);
    rmSync(file);
    expect(await upload("src/a, b?.ts", "two\n")).toBe("src/a, b?.ts");
    expect(db.query("SELECT * FROM files").all()).toEqual([]);
    expect((await openFile()).text.toString()).toBe("two\n");
  });

  test("can be uploaded to a new directory, which has a name of its own", async () => {
    const add = async (path: string, inside: string[] = []) => {
      const { data } = await files().directory.post({ name: `session-1/${path}`, inside });
      return data?.name.replace("session-1/", "");
    };
    expect(await add("src", ["-p", "web", "web/a 'b'\n"])).toBe("src copy");
    expect(readdirSync(join(worktree, "src copy/web"))).toEqual(["a 'b'\n"]);
    expect(await upload("src copy/web/a", "a")).toBe("src copy/web/a");
    expect(await add("src/v1.2")).toBe("src/v1.2");
    expect(await add("src/v1.2")).toBe("src/v1.2 copy");
    for (const path of ["", "../a", ".git", "nope/a"]) expect(await add(path)).toBeUndefined();
    for (const path of ["", "..", "../a", "/a", "a/.git", "a/"]) {
      expect(await add("new", [path])).toBeUndefined();
    }
    expect(readdirSync(worktree).sort()).toEqual(["src", "src copy"]);
  });

  /** Asks for a file or directory as a browser does. */
  function download(path: string) {
    const query = new URLSearchParams({ name: `session-1/${path}` });
    return fetch(`http://localhost:${app.server?.port}/api/files/download?${query}`);
  }
  async function findDownloadError(path: string) {
    const { data } = await files()["download-error"].get({ query: { name: `session-1/${path}` } });
    return data?.error;
  }

  test("can be downloaded with its name and what was just typed, and never opens as a page", async () => {
    const { provider, text } = await openFile();
    text.insert(0, "zero\n");
    await until(() => !provider.hasUnsyncedChanges);
    const response = await download("src/a, b?.ts");
    expect(await response.text()).toBe("zero\none\n");
    const { headers } = response;
    expect(headers.get("content-disposition")).toBe("attachment; filename*=UTF-8''a%2C%20b%3F.ts");
    expect(headers.get("content-type")).toBe("application/octet-stream");
    expect(headers.get("x-content-type-options")).toBe("nosniff");
    expect(headers.get("cross-origin-resource-policy")).toBe("same-origin");

    const bytes = crypto.getRandomValues(new Uint8Array(3_000_000));
    writeFileSync(join(worktree, "ü ('*')\n.html"), bytes);
    const other = await download("ü ('*')\n.html");
    expect(Buffer.from(await other.arrayBuffer()).equals(bytes)).toBe(true);
    expect(other.headers.get("content-disposition")).toEndWith("''%C3%BC%20%28%27%2A%27%29%0A.html");
    expect(await findDownloadError("ü ('*')\n.html")).toBeNull();
  });

  test("is in the archive when its directory is downloaded", async () => {
    const { provider, text } = await openFile();
    text.insert(0, "zero\n");
    await until(() => !provider.hasUnsyncedChanges);
    mkdirSync(join(worktree, "src/-v1.2"));
    expect(await findDownloadError("src")).toBeNull();
    const response = await download("src");
    expect(response.headers.get("content-disposition")).toEndWith("''src.zip");
    const entries = readZip(await response.bytes());
    expect([...entries.keys()]).toEqual(["src/", "src/-v1.2/", "src/a, b?.ts"]);
    expect(entries.get("src/a, b?.ts")?.content.toString()).toBe("zero\none\n");
    expect(readZip(await (await download("src/-v1.2")).bytes()).size).toBe(1);
  });

  test("is not downloaded if it cannot be read, and an archive without it breaks off", async () => {
    mkdirSync(join(worktree, ".git"));
    for (const path of ["", "../a", "/a", ".git", "src/.git", "nope"]) {
      expect((await download(path)).status).toBe(409);
      expect(await findDownloadError(path)).toBe("The server could not read this");
    }
    chmodSync(file, 0);
    expect((await download("src/a, b?.ts")).status).toBe(409);
    expect(await findDownloadError("src/a, b?.ts")).toBe("The server could not read this");
    expect(await findDownloadError("src")).toBe("The server could not read 'src/a, b?.ts'");
    await expect(download("src").then((response) => response.bytes())).rejects.toThrow();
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
    writeFileSync(file, "");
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

  test("is sent as a data URI if it is an image in the worktree", async () => {
    const read = (name: string) => files().image.get({ query: { name } });
    const svg = '<svg xmlns="http://www.w3.org/2000/svg"/>';
    writeFileSync(join(worktree, "src/a, b?.svg"), svg);
    const { data } = await read("session-1/src/a, b?.svg");
    expect(data).toEqual({ uri: `data:image/svg+xml;base64,${btoa(svg)}` });

    mkdirSync(join(worktree, "directory.png"));
    writeFileSync(join(worktree, "../outside.png"), "");
    for (const path of [
      "src/a, b?.ts",
      "nope.png",
      "directory.png",
      "../outside.png",
      ".git/a.png",
      "a\0.png",
    ]) {
      expect((await read(`session-1/${path}`)).status).toBe(404);
    }
    expect((await read("session-9/src/a, b?.svg")).status).toBe(404);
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

describe("a buffer of a session", () => {
  const NAME = "session-1:buffer-a1";
  let worktree: string;

  beforeEach(() => {
    worktree = createTemporaryDirectory();
    db.run(
      "INSERT INTO workspaces (id, name, directory, last_opened_at, sandbox) VALUES (1, 'one', '/', 0, 0)",
    );
    const add = db.query("INSERT INTO sessions (workspace_id, name, worktree) VALUES (1, 'main', $worktree)");
    for (let i = 0; i < 2; i++) add.run({ worktree });
  });

  afterEach(() => rmSync(worktree, { recursive: true }));

  /** Opens a buffer or file in another browser, which can have the document already. */
  async function openText(name: string = NAME, token = "", document = new Doc()) {
    const statuses: FileStatus[] = [];
    const provider = new HocuspocusProvider({
      url: url(),
      name,
      token,
      document,
      onStateless: ({ payload }) => statuses.push(JSON.parse(payload)),
    });
    providers.push(provider);
    await until(() => provider.isSynced && statuses.length > 0);
    return { provider, statuses, document, text: document.getText(FILE_TEXT) };
  }

  /** Gives it a tab, as the browser that adds it does. */
  async function addTab(title = "Buffer") {
    const { provider } = await open("session-1");
    const tabs = provider.document.getMap(TABS);
    tabs.set("buffer-a1", { area: "main", position: 0, name: title });
    await until(() => !provider.hasUnsyncedChanges);
    return tabs;
  }

  const api = () => treaty<Api>(`localhost:${app.server?.port}`).api;
  const save = (path: string, name: string = NAME) =>
    api().buffers.save.post({ name, to: `session-1/${path}` });
  const stored = () => db.query("SELECT session_id, id FROM buffers").values();

  test("has the same text in every browser, also after a restart, and is not in the worktree", async () => {
    const [one, two] = [await openText(), await openText()];
    expect(one.statuses).toEqual([{ id: "buffer-a1" }]);
    one.text.insert(0, "text");
    await until(() => two.text.toString() === "text");
    for (const { provider } of [one, two]) provider.destroy();
    await until(() => db.query("SELECT 1 FROM buffers WHERE state IS NOT NULL").all().length === 1);

    await app.stop(true);
    app = createOpenApp(db);
    app.listen(0);
    expect((await openText()).text.toString()).toBe("text");
    // Another session has nothing to do with it.
    expect((await openText("session-2:buffer-a1")).text.toString()).toBe("");
    expect(readdirSync(worktree)).toEqual([]);
    expect(savedCount()).toBe(0);
  });

  test("is deleted when its tab closes, but not when that moves, and nothing brings it back", async () => {
    const tabs = await addTab();
    const { provider, text, document } = await openText();
    text.insert(0, "text");
    tabs.set("buffer-a1", { area: "bottom", position: 3, name: "mine" });
    await Bun.sleep(300);
    expect(stored()).toEqual([[1, "buffer-a1"]]);
    tabs.delete("buffer-a1");
    await until(() => stored().length === 0);
    text.insert(0, "late");
    await until(() => !provider.hasUnsyncedChanges);
    provider.destroy();
    await Bun.sleep(300);

    const late = new HocuspocusProvider({ url: url(), name: NAME, token: "buffer-a1", document });
    providers.push(late);
    let isRefused = false;
    late.on("authenticationFailed", () => {
      isRefused = true;
    });
    await until(() => isRefused);
    expect(stored()).toEqual([]);
  });

  test("is deleted with its session, also while it is open", async () => {
    const { provider, text } = await openText();
    db.run("DELETE FROM sessions WHERE id = 1");
    text.insert(0, "text");
    await until(() => !provider.hasUnsyncedChanges);
    await Bun.sleep(300);
    expect(stored()).toEqual([]);
  });

  test("is saved to a new file, which goes on with its document", async () => {
    const { provider, text, document } = await openText();
    text.insert(0, "text\n");
    await until(() => !provider.hasUnsyncedChanges);
    // Right away, before it is in the database.
    expect((await save("new/deep/a, b?.ts")).status).toBe(200);
    const file = join(worktree, "new/deep/a, b?.ts");
    expect(readFileSync(file, "utf8")).toBe("text\n");
    // It only goes with its tab.
    expect(stored()).toEqual([[1, "buffer-a1"]]);
    provider.destroy();

    const saved = await openText("session-1/new/deep/a, b?.ts", "buffer-a1", document);
    saved.text.insert(0, "more ");
    await until(() => readFileSync(file, "utf8") === "more text\n");
    expect((await openText("session-1/new/deep/a, b?.ts")).text.toString()).toBe("more text\n");
  });

  test("can be saved while no browser has it open, and without any text", async () => {
    const { provider, text } = await openText();
    expect((await save("empty")).status).toBe(200);
    expect(readFileSync(join(worktree, "empty"), "utf8")).toBe("");
    text.insert(0, "text");
    await until(() => !provider.hasUnsyncedChanges);
    provider.destroy();
    await until(() => db.query("SELECT 1 FROM buffers WHERE state IS NOT NULL").all().length === 1);
    expect((await save("full")).status).toBe(200);
    expect(readFileSync(join(worktree, "full"), "utf8")).toBe("text");
  });

  test("is not saved in the place of something else, or out of the worktree", async () => {
    const { provider, text } = await openText();
    text.insert(0, "text");
    await until(() => !provider.hasUnsyncedChanges);
    mkdirSync(join(worktree, "src"));
    writeFileSync(join(worktree, "src/a"), "one");
    symlinkSync("nowhere", join(worktree, "link"));
    for (const [path, name] of [
      ["src", "src"],
      ["src/a", "a"],
      ["link", "link"],
    ] as const) {
      const { error } = await save(path);
      expect(error?.value).toEqual({ error: `There is already something with the name '${name}'` });
    }
    for (const path of ["", "../a", "/a", "src/", ".git/a", "src/./b"]) {
      const { error } = await save(path);
      expect(error?.value).toEqual({ error: `'${path}' is not the path of a file in the worktree` });
    }
    for (const [path, name] of [
      ["src/a/b", NAME],
      ["a\0", NAME],
      ["new", "session-1:buffer-nope"],
      ["new", "session-1"],
    ]) {
      const { error } = await save(path ?? "", name);
      expect(error?.value).toEqual({ error: "The server could not save this buffer" });
    }
    // Nor in the worktree of another session.
    expect((await api().buffers.save.post({ name: NAME, to: "session-2/new" })).status).toBe(409);
    expect(readdirSync(worktree).sort()).toEqual(["link", "src"]);
    expect(readFileSync(join(worktree, "src/a"), "utf8")).toBe("one");
  });

  test("has nothing of a file that had its new name before", async () => {
    const file = join(worktree, "a");
    writeFileSync(file, "one");
    const before = await openText("session-1/a");
    before.text.insert(0, "zero ");
    await until(() => readFileSync(file, "utf8") === "zero one");
    before.provider.destroy();
    await until(() => db.query("SELECT 1 FROM files WHERE disk_state IS NULL").all().length === 1);
    rmSync(file);

    const { provider, text } = await openText();
    text.insert(0, "text");
    await until(() => !provider.hasUnsyncedChanges);
    expect((await save("a")).status).toBe(200);
    expect((await openText("session-1/a")).text.toString()).toBe("text");
    expect(readFileSync(file, "utf8")).toBe("text");
  });

  test("is empty until it has a text, and again without that, whether or not a browser has it open", async () => {
    const isEmpty = async (name: string = NAME) =>
      (await api().buffers.empty.get({ query: { name } })).data?.isEmpty;
    expect(await isEmpty()).toBe(true);
    const { provider, text } = await openText();
    expect(await isEmpty()).toBe(true);
    text.insert(0, "\n");
    await until(() => !provider.hasUnsyncedChanges);
    expect(await isEmpty()).toBe(false);
    text.delete(0, 1);
    await until(() => !provider.hasUnsyncedChanges);
    expect(await isEmpty()).toBe(true);
    text.insert(0, "text");
    await until(() => !provider.hasUnsyncedChanges);
    provider.destroy();
    await Bun.sleep(300);
    expect(await isEmpty()).toBe(false);
    // These are not buffers.
    for (const name of ["session-1", "session-1/a", "layout"]) expect(await isEmpty(name)).toBe(false);
  });

  test("keeps its session from closing without force if it has a text, by the name of its tab", async () => {
    const tabs = await addTab("mine");
    tabs.set("buffer-b2", { area: "bottom", position: 0, name: "Buffer 2" });
    tabs.set("buffer-c3", { area: "bottom", position: 1, name: "empty" });
    await openText("session-1:buffer-c3");
    for (const name of [NAME, "session-1:buffer-b2"]) {
      const { provider, text } = await openText(name);
      text.insert(0, "text");
      await until(() => !provider.hasUnsyncedChanges);
    }
    await until(() => db.query("SELECT 1 FROM sessions WHERE state IS NOT NULL").all().length === 1);
    const close = (force?: boolean) =>
      api()
        .workspaces({ name: "one" })
        .sessions({ id: 1 })
        .delete(null, { query: { window: "me", force } });
    const obstacles = { others: 1, terminals: [], buffers: ["Buffer 2", "mine"], queries: [] };
    expect((await close()).error?.value).toEqual(obstacles);
    // Also when no window has the session open.
    for (const provider of providers) provider.destroy();
    await Bun.sleep(300);
    expect((await close()).error?.value).toEqual({ ...obstacles, others: 0 });
    expect((await close(true)).status).toBe(200);
    expect(stored()).toEqual([]);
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
  "session-1:",
  "session-1:a",
  "session-1:buffer-",
  "session-2:buffer-a",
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
