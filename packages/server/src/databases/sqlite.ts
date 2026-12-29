import { open, stat } from "node:fs/promises";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { expandHome } from "../directories.ts";
import { SQLITE_COMMAND } from "./sqlite-command.ts";
import type { QueryAnswer, SqliteRequest, SqliteResponse } from "./sqlite-process.ts";
import { DatabaseError, type DatabaseSchema, type Driver } from "./types.ts";

/** What it takes to open an SQLite database. */
export interface SqliteOptions {
  /** An absolute path, or else the one from the worktree of a session, each of which has a file of its own there. */
  file: string;
}

/** What the file of a database starts with. */
const HEADER = "SQLite format 3\0";

/** The databases that are a file for SQLite. Each request has a process of its own, as it says there. */
export const sqlite: Driver<SqliteOptions> = {
  describe: ({ file }) => file,
  readSchema: ({ file }, worktree, signal) =>
    request<DatabaseSchema>({ file: resolve(worktree, file) }, signal),
  query: ({ file }, worktree, query, signal) =>
    request<QueryAnswer>({ file: resolve(worktree, file), query }, signal),
};

/**
 * Finds the database that a path is for, which starts from the worktree if it is not a full one. A full path is the same
 * file for every session, also if it leads into a worktree.
 */
export async function findSqliteFile(path: string, worktree: string): Promise<SqliteOptions> {
  if (!path) throw new DatabaseError("Enter a path");
  const expanded = expandHome(path);
  const file = resolve(worktree, expanded);
  await checkFile(file);
  if (!(await isSqlite(file))) throw new DatabaseError(`'${file}' is not an SQLite database`);
  const fromWorktree = relative(worktree, file);
  // Outside of the worktree there is only one of it.
  return { file: isAbsolute(expanded) || fromWorktree.startsWith("../") ? file : fromWorktree };
}

async function checkFile(file: string) {
  const stats = await stat(file).catch(() => null);
  if (!stats) throw new DatabaseError(`There is no file '${file}'`);
  if (!stats.isFile()) throw new DatabaseError(`'${file}' is not a file`);
}

async function isSqlite(file: string) {
  try {
    const handle = await open(file);
    try {
      const { buffer, bytesRead } = await handle.read(Buffer.alloc(HEADER.length), 0, HEADER.length, 0);
      // An empty file is a database without any tables.
      return bytesRead === 0 || buffer.toString("latin1") === HEADER;
    } finally {
      await handle.close();
    }
  } catch {
    throw new DatabaseError(`The server cannot read '${file}'`);
  }
}

async function request<Answer extends DatabaseSchema | QueryAnswer>(
  content: SqliteRequest,
  signal: AbortSignal,
) {
  const { file } = content;
  // SQLite only says that it cannot open it.
  await checkFile(file);
  signal.throwIfAborted();
  const child = Bun.spawn(getCommand(), {
    // What a query attaches is found from here.
    cwd: dirname(file),
    stdin: new Blob([JSON.stringify(content)]),
    stdout: "pipe",
    stderr: "inherit",
    signal,
    killSignal: "SIGKILL",
  });
  const output = await new Response(child.stdout).text();
  const code = await child.exited;
  signal.throwIfAborted();
  if (code !== 0) throw new DatabaseError("SQLite stopped before it was done");
  const response: SqliteResponse = JSON.parse(output);
  if ("error" in response) throw new DatabaseError(response.error);
  return response.answer as Answer;
}

/** Starts this program again, for a request. In development, that is Bun with a file. */
function getCommand() {
  const program = Bun.isStandaloneExecutable ? [] : [join(import.meta.dir, "..", "index.ts")];
  return [process.execPath, ...program, SQLITE_COMMAND];
}
