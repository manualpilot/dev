import { Database } from "bun:sqlite";
import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { getDatabasePath, migrate, openDatabase } from "./database.ts";
import { MIGRATIONS } from "./migrations/index.ts";

const FIRST = "CREATE TABLE a (x); INSERT INTO a VALUES (1);";
const SECOND = "ALTER TABLE a ADD COLUMN y; INSERT INTO a VALUES (2, 2);";

const { DATABASE_PATH, NODE_ENV, XDG_CONFIG_HOME } = process.env;

function setEnvironment(values: Record<string, string | undefined>) {
  for (const [name, value] of Object.entries(values)) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
}

afterEach(() => setEnvironment({ DATABASE_PATH, NODE_ENV, XDG_CONFIG_HOME }));

test.each([
  ["production", undefined, "/srv/config/mp-dev/mp-dev.sqlite"],
  [undefined, undefined, resolve("data/mp-dev.sqlite")],
  ["production", "/srv/other.sqlite", "/srv/other.sqlite"],
  [undefined, "/srv/other.sqlite", "/srv/other.sqlite"],
])("with NODE_ENV %j and DATABASE_PATH %j, the database is %s", (mode, path, expected) => {
  setEnvironment({ NODE_ENV: mode, DATABASE_PATH: path, XDG_CONFIG_HOME: "/srv/config" });
  expect(getDatabasePath()).toBe(expected);
});

function rows(db: Database) {
  return db.query("SELECT * FROM a").values();
}

test("a database only gets the migrations that it has not had yet", () => {
  const db = new Database(":memory:");
  migrate(db, [FIRST]);
  expect(rows(db)).toEqual([[1]]);
  migrate(db, [FIRST, SECOND]);
  migrate(db, [FIRST, SECOND]);
  expect(rows(db)).toEqual([
    [1, null],
    [2, 2],
  ]);
});

test("a migration that fails leaves the database as it was", () => {
  const db = new Database(":memory:");
  migrate(db, [FIRST]);
  expect(() =>
    migrate(db, [FIRST, SECOND, "INSERT INTO a VALUES (3, 3); INSERT INTO b VALUES (1);"]),
  ).toThrow("no such table: b");
  expect(rows(db)).toEqual([[1]]);
  migrate(db, [FIRST, SECOND]);
  expect(rows(db)).toHaveLength(2);
});

test("a database from a newer version is refused", () => {
  const db = new Database(":memory:");
  migrate(db, [FIRST, SECOND]);
  expect(() => migrate(db, [FIRST])).toThrow("newer version");
});

test("the file is created along with its directory, and keeps its data", () => {
  const directory = mkdtempSync(join(tmpdir(), "mp-dev-"));
  try {
    const path = join(directory, "data", "test.sqlite");
    const db = openDatabase(path);
    db.run("INSERT INTO workspaces (name, directory, last_opened_at) VALUES ('kept', '/', 0)");
    db.close();

    const reopened = openDatabase(path);
    expect(reopened.query("SELECT name FROM workspaces").values()).toEqual([["kept"]]);
    reopened.close();
  } finally {
    rmSync(directory, { recursive: true });
  }
});

test("the sessions from before worktrees keep their tabs, in the directory of their workspace", () => {
  const db = new Database(":memory:");
  migrate(db, MIGRATIONS.slice(0, 1));
  db.run("INSERT INTO workspaces (id, name, directory, last_opened_at) VALUES (7, 'one', '/srv/one', 0)");
  const add = db.query("INSERT INTO sessions (id, workspace_id, number, name, state) VALUES (?, 7, ?, ?, ?)");
  add.run(3, 1, "1", new Uint8Array([1, 2]));
  add.run(5, 2, "mine", null);
  add.run(9, 3, "3", null);
  db.run("DELETE FROM sessions WHERE id = 9");

  migrate(db, MIGRATIONS.slice(0, 2));
  expect(db.query("SELECT id, workspace_id, name, worktree, state FROM sessions").values()).toEqual([
    [3, 7, "1", "/srv/one", new Uint8Array([1, 2])],
    [5, 7, "mine", "/srv/one", null],
  ]);
  db.run("INSERT INTO sessions (workspace_id, name, worktree) VALUES (7, 'new', '/')");
  expect(db.query("SELECT max(id) FROM sessions").values()).toEqual([[10]]);
});

test("the workspaces from before sandboxes have them, and start with new sessions", () => {
  const db = new Database(":memory:");
  migrate(db, MIGRATIONS.slice(0, 9));
  db.run("INSERT INTO workspaces (id, name, directory, last_opened_at) VALUES (7, 'one', '/srv/one', 0)");
  db.run("INSERT INTO sessions (id, workspace_id, name, worktree) VALUES (3, 7, 'main', '/srv/one')");
  db.run("INSERT INTO files (session_id, path, document_id, state) VALUES (3, 'a', 'b', x'00')");
  db.run("INSERT INTO buffers (session_id, id) VALUES (3, 'buffer-a')");
  db.run("INSERT INTO forwards (session_id, local_port, public_port, enabled) VALUES (3, 1, 2, 1)");

  migrate(db, MIGRATIONS);
  expect(db.query("SELECT name, directory, sandbox FROM workspaces").values()).toEqual([
    ["one", "/srv/one", 1],
  ]);
  for (const table of ["sessions", "files", "buffers", "forwards"])
    expect(db.query(`SELECT * FROM ${table}`).values()).toEqual([]);
  db.run("INSERT INTO sessions (workspace_id, name, worktree) VALUES (7, 'new', '/')");
  expect(db.query("SELECT max(id) FROM sessions").values()).toEqual([[4]]);
});
