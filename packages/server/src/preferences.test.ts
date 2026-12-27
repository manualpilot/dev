import type { Database } from "bun:sqlite";
import { afterEach, beforeEach, expect, test } from "bun:test";
import { homedir } from "node:os";
import { join } from "node:path";
import { treaty } from "@elysiajs/eden";
import { createApi } from "./api.ts";
import { openDatabase } from "./database.ts";

const KEY = "git.defaultWorktreePath";
const configHome = process.env.XDG_CONFIG_HOME;

let db: Database;

function setConfigHome(path: string | undefined) {
  if (path === undefined) delete process.env.XDG_CONFIG_HOME;
  else process.env.XDG_CONFIG_HOME = path;
}

beforeEach(() => {
  db = openDatabase(":memory:");
});

afterEach(() => setConfigHome(configHome));

/** Starts the server with this XDG_CONFIG_HOME. */
function start(path?: string) {
  setConfigHome(path);
  return treaty(createApi(db)).api.preferences;
}

test.each([
  ["/srv/config", "/srv/config/mp-develop/worktrees"],
  [undefined, join(homedir(), ".config/mp-develop/worktrees")],
  ["", join(homedir(), ".config/mp-develop/worktrees")],
  ["not/absolute", join(homedir(), ".config/mp-develop/worktrees")],
])("with %j for XDG_CONFIG_HOME, worktrees go in %s", async (path, expected) => {
  expect((await start(path).get()).data).toMatchObject({ [KEY]: expected });
  expect(db.query("SELECT value FROM preferences WHERE key = ?").values(KEY)).toEqual([[expected]]);
});

test("the default is only for when there is no value yet", async () => {
  start("/first");
  const preferences = start("/second");
  expect((await preferences.get()).data).toMatchObject({ [KEY]: "/first/mp-develop/worktrees" });
  await preferences[KEY].put({ value: "/mine" });
  expect((await start("/third").get()).data).toMatchObject({ [KEY]: "/mine" });
});

test.each([
  ["/srv/work trees/", "/srv/work trees"],
  ["~/trees", join(homedir(), "trees")],
  ["/srv/../tmp", "/tmp"],
])("%j is saved as %s", async (value, expected) => {
  const preferences = start();
  expect((await preferences[KEY].put({ value })).data).toMatchObject({ [KEY]: expected });
  expect((await preferences.get()).data).toMatchObject({ [KEY]: expected });
});

test.each(["", "trees", "./trees", "~nobody"])("%j is refused", async (value) => {
  const preferences = start("/srv");
  expect((await preferences[KEY].put({ value })).status).toBe(400);
  expect((await preferences.get()).data).toMatchObject({ [KEY]: "/srv/mp-develop/worktrees" });
});

test("the cursor of the terminal can be changed", async () => {
  const cursor = (style: string, blink: boolean) => ({
    "terminal.cursorStyle": style,
    "terminal.cursorBlink": blink,
  });
  const preferences = start();
  expect((await preferences.get()).data).toMatchObject(cursor("bar", true));
  await preferences["terminal.cursorStyle"].put({ value: "block" });
  const { data } = await preferences["terminal.cursorBlink"].put({ value: false });
  expect(data).toMatchObject(cursor("block", false));
  expect((await start().get()).data).toMatchObject(cursor("block", false));
  await preferences["terminal.cursorBlink"].put({ value: true });
  expect((await preferences.get()).data).toMatchObject(cursor("block", true));
  // @ts-expect-error There is no such style.
  expect((await preferences["terminal.cursorStyle"].put({ value: "circle" })).status).toBe(422);
  expect((await preferences.get()).data).toMatchObject(cursor("block", true));
});

test("the cursor of the terminal without the focus can be changed", async () => {
  const KEY = "terminal.unfocusedCursorStyle";
  const preferences = start();
  expect((await preferences.get()).data).toMatchObject({ [KEY]: "bar" });
  expect((await preferences[KEY].put({ value: "outline" })).data).toMatchObject({ [KEY]: "outline" });
  expect((await start().get()).data).toMatchObject({ [KEY]: "outline", "terminal.cursorStyle": "bar" });
  // @ts-expect-error There is no such style.
  expect((await preferences[KEY].put({ value: "circle" })).status).toBe(422);
  expect((await preferences.get()).data).toMatchObject({ [KEY]: "outline" });
});

test("the fonts can be changed", async () => {
  const fonts = (ui: string, editor: string, terminal: string) => ({
    "font.ui": ui,
    "font.editor": editor,
    "font.terminal": terminal,
  });
  const preferences = start();
  expect((await preferences.get()).data).toMatchObject(fonts("roboto", "jetbrains-mono", "jetbrains-mono"));
  await preferences["font.ui"].put({ value: "fira" });
  await preferences["font.editor"].put({ value: "cascadia-code" });
  await preferences["font.terminal"].put({ value: "ibm-plex" });
  expect((await start().get()).data).toMatchObject(fonts("fira", "cascadia-code", "ibm-plex"));
  // @ts-expect-error This one is only monospace.
  expect((await preferences["font.ui"].put({ value: "jetbrains-mono" })).status).toBe(422);
  expect((await preferences.get()).data).toMatchObject(fonts("fira", "cascadia-code", "ibm-plex"));
});
