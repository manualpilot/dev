import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { migrate, openDatabase } from "./database.ts";

const FIRST = "CREATE TABLE a (x); INSERT INTO a VALUES (1);";
const SECOND = "ALTER TABLE a ADD COLUMN y; INSERT INTO a VALUES (2, 2);";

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
  const directory = mkdtempSync(join(tmpdir(), "develop-"));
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
