import { Database } from "bun:sqlite";
import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { MIGRATIONS } from "./migrations/index.ts";
import { getConfigDirectory } from "./preferences.ts";

/** In development, the database is in the working directory, apart from that of an installed server. */
export function getDatabasePath() {
  if (process.env.DATABASE_PATH) return process.env.DATABASE_PATH;
  // The build only fills in NODE_ENV where it is written out like this.
  return join(process.env.NODE_ENV === "production" ? getConfigDirectory() : "data", "develop.sqlite");
}

/** Opens the database in a file, or ":memory:", with the latest schema. A missing file is created. */
export function openDatabase(path: string) {
  mkdirSync(dirname(path), { recursive: true });
  const db = new Database(path, { create: true, strict: true });
  // In milliseconds. Another process can write too, e.g. to set the password.
  db.run("PRAGMA busy_timeout = 5000");
  migrate(db, MIGRATIONS);
  // SQLite ignores foreign keys otherwise. Not before the migrations, which may have to replace a table.
  db.run("PRAGMA foreign_keys = ON");
  return db;
}

/**
 * Runs the migrations that the database has not had yet: all of them, or none if one fails. SQLite's
 * user_version keeps how many it has had.
 */
export function migrate(db: Database, migrations: readonly string[]) {
  db.transaction(() => {
    const done = db.query<{ user_version: number }, []>("PRAGMA user_version").get()?.user_version ?? 0;
    if (done > migrations.length) {
      throw new Error(`the database is from a newer version: it has had ${done} migrations`);
    }
    for (const sql of migrations.slice(done)) db.run(sql);
    db.run(`PRAGMA user_version = ${migrations.length}`);
  }).immediate();
}
