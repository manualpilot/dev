import { basename, isAbsolute, relative, resolve } from "node:path";
import { expandHome } from "../directories.ts";
import { getServerCommand } from "../sandbox/bubblewrap.ts";
import { readAnswer } from "./answers.ts";
import { SQLITE_COMMAND } from "./sqlite-command.ts";
import type { SqliteRequest } from "./sqlite-process.ts";
import {
  DatabaseError,
  type DatabasePlace,
  type DatabaseSchema,
  type Driver,
  type QueryAnswer,
} from "./types.ts";

/** What it takes to open an SQLite database. */
export interface SqliteOptions {
  /** An absolute path, or else the one from the worktree of a session, each of which has a file of its own there. */
  file: string;
}

/** The databases that are a file for SQLite. Each request has a process of its own, as it says there. */
export const sqlite: Driver<SqliteOptions> = {
  name: ({ file }) => basename(file),
  describe: ({ file }) => file,
  readSchema: ({ file }, place, signal) =>
    request<DatabaseSchema>({ kind: "schema", file: resolve(place.worktree, file) }, place, signal),
  query: ({ file }, place, query, signal) =>
    request<QueryAnswer>({ kind: "query", file: resolve(place.worktree, file), query }, place, signal),
};

/**
 * Finds the database that a path is for, which starts from the worktree if it is not a full one. A full path is the same
 * file for every session, also if it leads into a worktree.
 */
export async function findSqliteFile(path: string, place: DatabasePlace): Promise<SqliteOptions> {
  if (!path) throw new DatabaseError("Enter a path");
  const expanded = expandHome(path);
  const file = resolve(place.worktree, expanded);
  await request<null>({ kind: "check", file }, place);
  const fromWorktree = relative(place.worktree, file);
  // Outside of the worktree there is only one of it.
  return { file: isAbsolute(expanded) || fromWorktree.startsWith("../") ? file : fromWorktree };
}

async function request<Answer>(
  content: SqliteRequest,
  { worktree, run, isSandboxed }: DatabasePlace,
  signal?: AbortSignal,
) {
  signal?.throwIfAborted();
  const child = await run([...getServerCommand(isSandboxed), SQLITE_COMMAND], {
    cwd: worktree,
    stdin: Buffer.from(JSON.stringify(content)),
    signal,
  });
  return readAnswer<Answer>(child, signal);
}
