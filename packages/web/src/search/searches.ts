import { randomId } from "@mantine/hooks";
import type { SessionDocumentName } from "@manualpilot/mp-dev-server/documents";
import type { Search, SearchResult } from "@manualpilot/mp-dev-server/search";
import type { Doc } from "yjs";
import { api } from "../api.ts";
import { SharedStates, useSharedStates } from "../databases/shared-states.ts";
import { useSharedMap } from "../useSharedDocument.ts";

/** The id of the view with the results, of which a session has one. */
export const SEARCH_RESULTS_VIEW = "search-results";

/** A search that was started, which is another one each time. */
export interface StartedSearch extends Search {
  id: string;
}

/** What the form has at first. A search from an older version can be without some of it. */
const EMPTY: Search = {
  pattern: "",
  isRegex: false,
  isCaseSensitive: false,
  excluded: [],
  includesIgnored: false,
};

interface SearchState {
  /** The search that this is about. */
  id: string;
  /** What it found, or what the one before did for as long as it runs. */
  result?: SearchResult;
  error?: string;
  /** Stops it while it runs. */
  running?: AbortController;
  /** The key of the row with what was opened last. */
  opened?: string;
}

/** What this window has of the last search in each session. */
const searches = new SharedStates<SessionDocumentName, SearchState>();

export function useSearch(session: SessionDocumentName) {
  return useSharedStates(searches).get(session);
}

/** The last search in a session is in the document of that. Every window that shows the results looks for them itself. */
function getSearchMap(doc: Doc) {
  return doc.getMap<StartedSearch>("search");
}

export function useStartedSearch(doc: Doc): StartedSearch | undefined {
  return useSharedMap(getSearchMap(doc)).last;
}

export function startSearch(doc: Doc, search: Search) {
  getSearchMap(doc).set("last", { ...search, id: randomId("") });
}

/** Finds the results in this window, unless it has them, or is about to. The search before that ends. */
export async function runSearch(session: SessionDocumentName, { id, ...search }: StartedSearch) {
  const before = searches.getAll().get(session);
  if (before?.id === id) return;
  const running = new AbortController();
  searches.set(session, { id, result: before?.result, running });
  before?.running?.abort();
  const finish = (state: Pick<SearchState, "result" | "error">) => {
    // There can be another one by now, or the tab is closed.
    if (searches.getAll().get(session)?.running === running) searches.set(session, { id, ...state });
  };
  running.signal.addEventListener("abort", () => finish({ error: "The search was stopped" }));
  const problem = "The server could not search";
  try {
    const { data, error } = await api.search.post(
      { session, ...EMPTY, ...search },
      { fetch: { signal: running.signal } },
    );
    if (data) return finish({ result: data });
    const isKnown = error?.status === 400 || error?.status === 409;
    finish({ error: isKnown && "error" in error.value ? error.value.error : problem });
  } catch {
    // The answer ended halfway. If that is because it was stopped, this changes nothing anymore.
    finish({ error: problem });
  }
}

export function stopSearch(session: SessionDocumentName) {
  searches.getAll().get(session)?.running?.abort();
}

/** Keeps which row was opened, which shows the next time that the results do. */
export function markOpened(session: SessionDocumentName, opened: string) {
  const state = searches.getAll().get(session);
  if (state) searches.set(session, { ...state, opened });
}

/** Forgets the results in a session, as their tab is closed. */
export function forgetSearch(session: SessionDocumentName) {
  const state = searches.getAll().get(session);
  if (!state) return;
  searches.set(session, undefined);
  state.running?.abort();
}

/** What is filled in and was not started yet. It stays when the panel shows another view for a while. */
const drafts = new SharedStates<SessionDocumentName, Search>();

/** What the form of a session has, which is the last search at first. */
export function useSearchDraft(session: SessionDocumentName, doc: Doc) {
  const started = useStartedSearch(doc);
  const search = { ...EMPTY, ...(useSharedStates(drafts).get(session) ?? started) };
  return { search, change: (parts: Partial<Search>) => drafts.set(session, { ...search, ...parts }) };
}
