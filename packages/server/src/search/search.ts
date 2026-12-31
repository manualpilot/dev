import type { Database } from "bun:sqlite";
import { Elysia, t } from "elysia";
import { toSessionId } from "../documents.ts";
import { getServerCommand, SandboxError } from "../sandbox/bubblewrap.ts";
import type { openSandboxes } from "../sandbox/sandboxes.ts";
import { toRegExp } from "./pattern.ts";
import { SEARCH_COMMAND } from "./search-command.ts";
import type { Search, SearchResult } from "./types.ts";

/** Searches the files of the sessions. For one with a sandbox, that happens in there. */
export function openSearch(db: Database, sandboxes: ReturnType<typeof openSandboxes>) {
  const findSession = db.query<{ worktree: string }, [{ id: number }]>(
    "SELECT worktree FROM sessions WHERE id = $id",
  );
  const stopping = new AbortController();
  return {
    /** Returns undefined if there is no such session. Stops when the signal says so. */
    run: async (id: number, search: Search, requested: AbortSignal): Promise<SearchResult | undefined> => {
      const session = findSession.get({ id });
      if (!session) return;
      const signal = AbortSignal.any([requested, stopping.signal]);
      signal.throwIfAborted();
      const child = await sandboxes.getRun(id)([...getServerCommand(sandboxes.has(id)), SEARCH_COMMAND], {
        cwd: session.worktree,
        stdin: Buffer.from(JSON.stringify(search)),
        signal,
      });
      const output = await new Response(child.stdout).text();
      const code = await child.exited;
      signal.throwIfAborted();
      if (code !== 0) throw new Error(`The search ended with code ${code}`);
      return JSON.parse(output);
    },
    /** Ends what still runs. */
    stop: () => stopping.abort(),
  };
}

/** The API to search the files of a session, under /search. The session is given by the name of its document. */
export function createSearchApi(search: ReturnType<typeof openSearch>) {
  return new Elysia().post(
    "/search",
    // It stops when the one that asked for it is gone.
    async ({ body: { session, ...wanted }, request, server, status }) => {
      try {
        toRegExp(wanted);
      } catch {
        return status(400, { error: "Invalid regular expression" });
      }
      // It can take long in a large repository.
      server?.timeout(request, 0);
      const id = toSessionId(session);
      try {
        const result = id && (await search.run(id, wanted, request.signal));
        return result || status(404, { error: "Not found" });
      } catch (error) {
        return status(409, { error: toMessage(error) });
      }
    },
    {
      body: t.Object({
        session: t.String(),
        pattern: t.String({ minLength: 1 }),
        isRegex: t.Boolean(),
        isCaseSensitive: t.Boolean(),
        excluded: t.Array(t.String()),
        includesIgnored: t.Boolean(),
      }),
    },
  );
}

function toMessage(error: unknown) {
  if (error instanceof SandboxError) return error.message;
  if (error instanceof Error && error.name === "AbortError") return "The search was stopped";
  console.error(error);
  return "The server could not search the files";
}
