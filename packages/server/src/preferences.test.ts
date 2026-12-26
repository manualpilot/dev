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
  expect((await start(path).get()).data).toEqual({ [KEY]: expected });
  expect(db.query("SELECT key, value FROM preferences").values()).toEqual([[KEY, expected]]);
});

test("the default is only for when there is no value yet", async () => {
  start("/first");
  const preferences = start("/second");
  expect((await preferences.get()).data).toEqual({ [KEY]: "/first/mp-develop/worktrees" });
  await preferences[KEY].put({ value: "/mine" });
  expect((await start("/third").get()).data).toEqual({ [KEY]: "/mine" });
});

test.each([
  ["/srv/work trees/", "/srv/work trees"],
  ["~/trees", join(homedir(), "trees")],
  ["/srv/../tmp", "/tmp"],
])("%j is saved as %s", async (value, expected) => {
  const preferences = start();
  expect((await preferences[KEY].put({ value })).data).toEqual({ [KEY]: expected });
  expect((await preferences.get()).data).toEqual({ [KEY]: expected });
});

test.each(["", "trees", "./trees", "~nobody"])("%j is refused", async (value) => {
  const preferences = start("/srv");
  expect((await preferences[KEY].put({ value })).status).toBe(400);
  expect((await preferences.get()).data).toEqual({ [KEY]: "/srv/mp-develop/worktrees" });
});
