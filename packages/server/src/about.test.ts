import type { Database } from "bun:sqlite";
import { afterEach, beforeEach, expect, test } from "bun:test";
import { rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { treaty } from "@elysiajs/eden";
import { HocuspocusProvider } from "@hocuspocus/provider";
import { Doc, encodeStateAsUpdate } from "yjs";
import type { Api } from "./api.ts";
import { readBuild } from "./build.ts";
import { openDatabase } from "./database.ts";
import { TABS } from "./tabs.ts";
import type { TerminalName, TerminalRequest } from "./terminals.ts";
import { createOpenApp } from "./test-app.ts";
import { createTemporaryDirectory, git } from "./test-repository.ts";

const { SHELL, HOME, RELEASE_VERSION } = process.env;

let root: string;
let db: Database;
let app: ReturnType<typeof createOpenApp>;
/** What to call to close what a test has opened. */
let closers: (() => void)[];

beforeEach(() => {
  root = createTemporaryDirectory();
  writeFileSync(join(root, ".profile"), "PS1='$ '\n");
  Object.assign(process.env, { SHELL: "/bin/sh", HOME: root });
  db = openDatabase(":memory:");
  app = createOpenApp(db);
  app.listen(0);
  closers = [];
});

afterEach(async () => {
  for (const close of closers) close();
  await app.stop(true);
  Object.assign(process.env, { SHELL, HOME });
  rmSync(root, { recursive: true });
});

function addWorkspace(id: number) {
  db.query(
    "INSERT INTO workspaces (id, name, directory, last_opened_at, sandbox) VALUES ($id, $name, '/', 0, 0)",
  ).run({
    id,
    name: `workspace-${id}`,
  });
}

function addSession(id: number, workspace: number, worktree: string, tabs: readonly string[] = []) {
  const doc = new Doc();
  for (const tab of tabs) doc.getMap(TABS).set(tab, { area: "main", position: 0 });
  db.query(
    `INSERT INTO sessions (id, workspace_id, name, worktree, state)
     VALUES ($id, $workspace, 'main', $worktree, $state)`,
  ).run({ id, workspace, worktree, state: tabs.length > 0 ? encodeStateAsUpdate(doc) : null });
}

async function read() {
  const { data } = await treaty<Api>(`http://localhost:${app.server?.port}`).api.about.get();
  if (!data) throw new Error("there is no answer");
  return data;
}

/** Waits until the counts are these. */
async function expectCounts(expected: Partial<Awaited<ReturnType<typeof read>>>) {
  const end = Date.now() + 3000;
  while (!Bun.deepMatch(expected, await read()) && Date.now() < end) await Bun.sleep(10);
  expect(await read()).toMatchObject(expected);
}

/** Opens a session as a window would. */
async function open(session: number, window: string) {
  const url = `ws://localhost:${app.server?.port}/api/documents?window=${window}`;
  const { promise, resolve } = Promise.withResolvers<void>();
  const provider = new HocuspocusProvider({ url, name: `session-${session}`, onSynced: () => resolve() });
  closers.push(() => provider.destroy());
  await promise;
  return provider;
}

/** Shows a terminal as a window would, and returns a function that types in it. */
async function show(name: TerminalName) {
  const socket = new WebSocket(`ws://localhost:${app.server?.port}/api/terminals?name=${name}`);
  closers.push(() => socket.close());
  const request = (message: TerminalRequest) => socket.send(JSON.stringify(message));
  const { promise, resolve } = Promise.withResolvers<void>();
  socket.addEventListener("open", () => request({ type: "size", cols: 80, rows: 24 }));
  let output = "";
  // The programs of the profile are in the foreground too, until the shell has its prompt.
  socket.addEventListener("message", ({ data }) => {
    if (typeof data !== "string") output += Buffer.from(data).toString();
    if (output.includes("$ ")) resolve();
  });
  await promise;
  return (data: string) => request({ type: "input", data });
}

test("a server without workspaces has nothing", async () => {
  expect(await read()).toEqual({
    version: null,
    commit: git(import.meta.dir, "rev-parse", "HEAD"),
    workspaces: 0,
    worktrees: 0,
    connectedSessions: 0,
    openFiles: 0,
    openTerminals: 0,
    busyTerminals: 0,
  });
});

test("only a release has a version", () => {
  process.env.RELEASE_VERSION = "1.2";
  expect(readBuild().version).toBe("1.2");
  if (RELEASE_VERSION === undefined) delete process.env.RELEASE_VERSION;
  else process.env.RELEASE_VERSION = RELEASE_VERSION;
});

test("a worktree that sessions share counts once", async () => {
  for (const id of [1, 2, 3]) addWorkspace(id);
  addSession(1, 1, "/one");
  addSession(2, 1, "/one");
  addSession(3, 2, "/two");
  expect(await read()).toMatchObject({ workspaces: 3, worktrees: 2 });
});

test("a session counts once while windows have it open", async () => {
  addWorkspace(1);
  for (const id of [1, 2, 3]) addSession(id, 1, `/${id}`);
  const one = await open(1, "a");
  const two = await open(1, "b");
  await open(2, "c");
  await expectCounts({ connectedSessions: 2 });
  one.destroy();
  await expectCounts({ connectedSessions: 2 });
  two.destroy();
  await expectCounts({ connectedSessions: 1 });
});

test("the tabs of all sessions count, whether or not a window has them open", async () => {
  addWorkspace(1);
  addSession(1, 1, "/one", ["file:a.ts", "file:src%2Fb.ts", "terminal-1"]);
  addSession(2, 1, "/two", ["file:a.ts"]);
  expect(await read()).toMatchObject({ connectedSessions: 0, openFiles: 3, openTerminals: 1 });

  const { document } = await open(2, "a");
  document.getMap(TABS).set("terminal-1", { area: "bottom", position: 0 });
  document.getMap(TABS).delete("file:a.ts");
  await expectCounts({ openFiles: 2, openTerminals: 2 });
});

test("a terminal is busy while its shell waits for a program", async () => {
  addWorkspace(1);
  addSession(1, 1, root);
  const [one, two] = [await show("session-1/terminal-1"), await show("session-1/terminal-2")];
  await show("session-1/terminal-3");
  await expectCounts({ busyTerminals: 0 });
  one("sleep 60\r");
  await expectCounts({ busyTerminals: 1 });
  two("sleep 60\r");
  await expectCounts({ busyTerminals: 2 });
  one("\x03");
  await expectCounts({ busyTerminals: 1 });
});
