import type { DatabaseKind, QueryResult } from "@manualpilot/mp-dev-server/databases";
import type { QueryDocumentName, SessionDocumentName } from "@manualpilot/mp-dev-server/documents";
import { api } from "../api.ts";
import { loadMonaco } from "../files/monaco.ts";
import { findFile } from "../files/open-files.ts";
import { DIALECTS, selectRows, type TableName } from "./dialects.ts";
import { parseQueryName } from "./query-views.ts";
import { SharedStates, useSharedStates } from "./shared-states.ts";

interface QueryState {
  /** What came of the last query in this window. */
  result?: QueryResult;
  /** Stops the one that runs. */
  running?: AbortController;
}

/** By the names of the documents with the text. */
const queries = new SharedStates<QueryDocumentName, QueryState>();

export function useQuery(name: QueryDocumentName): QueryState {
  return useSharedStates(queries).get(name) ?? {};
}

/** Runs a query, unless the one before still does. It goes on while its tab shows something else. */
export async function runQuery(name: QueryDocumentName, text: string) {
  const query = parseQueryName(name);
  const before = queries.getAll().get(name);
  if (!query || before?.running) return;
  const { session, sourceId } = query;
  const running = new AbortController();
  queries.set(name, { ...before, running });
  const finish = (result: QueryResult) => {
    // The tab can be closed by now.
    if (queries.getAll().get(name)?.running === running) queries.set(name, { result });
  };
  const fail = (error: string) => finish({ results: [], error, duration: 0 });
  running.signal.addEventListener("abort", () => fail("The query was stopped"));
  const problem = "The server could not run this query";
  try {
    const { data, error } = await api["data-sources"]({ id: sourceId }).query.post(
      { session, text },
      { fetch: { signal: running.signal } },
    );
    if (data) finish(data);
    else fail(error?.status === 409 ? error.value.error : problem);
  } catch {
    // The answer ended halfway. If that is because it was stopped, this changes nothing anymore.
    fail(problem);
  }
}

export function stopQuery(name: QueryDocumentName) {
  queries.getAll().get(name)?.running?.abort();
}

/**
 * Puts the query for the rows of a table or a view in the place of another one, and runs it. If that one still runs, it
 * stops. The text is there once it shows.
 */
export function showRows(name: QueryDocumentName, kind: DatabaseKind, table: TableName) {
  const text = selectRows(table, DIALECTS[kind]);
  const { running, ...others } = queries.getAll().get(name) ?? {};
  // Without this first, it would show that it was stopped.
  if (running) queries.set(name, others);
  running?.abort();
  runQuery(name, text);
  // If the editor does not load, that shows in place of the text.
  loadMonaco().then(
    (monaco) => findFile(monaco, name).replaceText(text),
    () => {},
  );
}

/** Forgets the results of a session other than these, as their tabs are closed, and stops what still runs. */
export function keepQueries(session: SessionDocumentName, names: readonly string[]) {
  for (const [name, { running }] of queries.getAll()) {
    if (!name.startsWith(`${session}:`) || names.includes(name)) continue;
    queries.set(name, undefined);
    running?.abort();
  }
}
