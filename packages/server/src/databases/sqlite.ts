import { isAbsolute, relative, resolve } from "node:path";
import { expandHome } from "../directories.ts";
import { getServerCommand } from "../sandbox/bubblewrap.ts";
import { SQLITE_COMMAND } from "./sqlite-command.ts";
import type { QueryAnswer, SqliteAnswer, SqliteRequest, SqliteResponse } from "./sqlite-process.ts";
import { DatabaseError, type DatabasePlace, type DatabaseSchema, type Driver } from "./types.ts";

/** What it takes to open an SQLite database. */
export interface SqliteOptions {
  /** An absolute path, or else the one from the worktree of a session, each of which has a file of its own there. */
  file: string;
}

/** The databases that are a file for SQLite. Each request has a process of its own, as it says there. */
export const sqlite: Driver<SqliteOptions> = {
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

async function request<Answer extends SqliteAnswer>(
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
  const output = await new Response(child.stdout).text();
  const code = await child.exited;
  signal?.throwIfAborted();
  if (code !== 0) throw new DatabaseError("SQLite stopped before it was done");
  const response: SqliteResponse = JSON.parse(output);
  if ("error" in response) throw new DatabaseError(response.error);
  return response.answer as Answer;
}
