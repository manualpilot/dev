import type { Database } from "bun:sqlite";
import { afterEach, beforeEach, expect, test } from "bun:test";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { treaty } from "@elysiajs/eden";
import { createApi } from "./api.ts";
import { openDatabase } from "./database.ts";

const KEY = "git.defaultWorktreePath";
const { NODE_ENV, XDG_CONFIG_HOME } = process.env;

let db: Database;

function setEnvironment(mode: string | undefined, configHome: string | undefined) {
  for (const [name, value] of Object.entries({ NODE_ENV: mode, XDG_CONFIG_HOME: configHome })) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
}

beforeEach(() => {
  db = openDatabase(":memory:");
});

afterEach(() => setEnvironment(NODE_ENV, XDG_CONFIG_HOME));

/** Starts the server with this XDG_CONFIG_HOME. */
function start(path?: string, mode = "production") {
  setEnvironment(mode, path);
  return treaty(createApi(db)).api.preferences;
}

test.each([
  ["/srv/config", "/srv/config/mp-dev/worktrees"],
  [undefined, join(homedir(), ".config/mp-dev/worktrees")],
  ["", join(homedir(), ".config/mp-dev/worktrees")],
  ["not/absolute", join(homedir(), ".config/mp-dev/worktrees")],
])("with %j for XDG_CONFIG_HOME, worktrees go in %s", async (path, expected) => {
  expect((await start(path).get()).data).toMatchObject({ [KEY]: expected });
  expect(db.query("SELECT value FROM preferences WHERE key = ?").values(KEY)).toEqual([[expected]]);
});

test("in development, worktrees go in the working directory", async () => {
  const preferences = start("/srv/config", "development");
  expect((await preferences.get()).data).toMatchObject({ [KEY]: resolve("data/worktrees") });
});

test("the default is only for when there is no value yet", async () => {
  start("/first");
  const preferences = start("/second");
  expect((await preferences.get()).data).toMatchObject({ [KEY]: "/first/mp-dev/worktrees" });
  await preferences[KEY].put({ value: "/mine" });
  expect((await start("/third").get()).data).toMatchObject({ [KEY]: "/mine" });
});

test("the defaults stay the same, whatever the values are", async () => {
  const preferences = start("/srv/config");
  const { data } = await preferences.get();
  await preferences[KEY].put({ value: "/mine" });
  expect((await preferences.defaults.get()).data).toEqual(data);
  expect(data).toMatchObject({ [KEY]: "/srv/config/mp-dev/worktrees" });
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
  expect((await preferences.get()).data).toMatchObject({ [KEY]: "/srv/mp-dev/worktrees" });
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

test("the terminal only copies what is selected right away once that is turned on", async () => {
  const KEY = "terminal.copyOnSelect";
  const preferences = start();
  expect((await preferences.get()).data).toMatchObject({ [KEY]: false });
  expect((await preferences[KEY].put({ value: true })).data).toMatchObject({ [KEY]: true });
  expect((await start().get()).data).toMatchObject({ [KEY]: true, "terminal.cursorBlink": true });
  expect((await preferences[KEY].put({ value: false })).data).toMatchObject({ [KEY]: false });
});

test("what the editor shows for whitespace and where it wraps lines can be changed", async () => {
  const editor = (whitespace: string, wrap: string, column: number) => ({
    "editor.renderWhitespace": whitespace,
    "editor.wordWrap": wrap,
    "editor.wordWrapColumn": column,
  });
  const preferences = start();
  expect((await preferences.get()).data).toMatchObject(editor("all", "on", 80));
  await preferences["editor.renderWhitespace"].put({ value: "trailing" });
  await preferences["editor.wordWrap"].put({ value: "bounded" });
  const { data } = await preferences["editor.wordWrapColumn"].put({ value: 120 });
  expect(data).toMatchObject(editor("trailing", "bounded", 120));
  expect((await start().get()).data).toMatchObject(editor("trailing", "bounded", 120));
  // @ts-expect-error There is no such way.
  expect((await preferences["editor.renderWhitespace"].put({ value: "some" })).status).toBe(422);
  // @ts-expect-error There is no such way.
  expect((await preferences["editor.wordWrap"].put({ value: "column" })).status).toBe(422);
  for (const value of [0, 1001, 80.5]) {
    expect((await preferences["editor.wordWrapColumn"].put({ value })).status).toBe(422);
  }
  expect((await preferences.get()).data).toMatchObject(editor("trailing", "bounded", 120));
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

test.each(["ui", "editor", "terminal"] as const)(
  "the size and the weight of the font for the %s can be changed",
  async (place) => {
    const [SIZE, WEIGHT] = [`fontSize.${place}`, `fontWeight.${place}`] as const;
    const preferences = start();
    expect((await preferences.get()).data).toMatchObject({ [SIZE]: 14, [WEIGHT]: "400" });
    expect((await preferences[SIZE].put({ value: 18 })).data).toMatchObject({ [SIZE]: 18 });
    expect((await preferences[WEIGHT].put({ value: "500" })).data).toMatchObject({ [WEIGHT]: "500" });
    expect((await start().get()).data).toMatchObject({ [SIZE]: 18, [WEIGHT]: "500" });
    const [min, max] = place === "ui" ? [10, 20] : [8, 32];
    for (const value of [min - 1, max + 1, 14.5]) {
      expect((await preferences[SIZE].put({ value })).status).toBe(422);
    }
    // @ts-expect-error There is no file for this one.
    expect((await preferences[WEIGHT].put({ value: "300" })).status).toBe(422);
    expect((await preferences.get()).data).toMatchObject({ [SIZE]: 18, [WEIGHT]: "500" });
    for (const value of [min, max]) {
      expect((await preferences[SIZE].put({ value })).data).toMatchObject({ [SIZE]: value });
    }
  },
);
