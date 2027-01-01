/**
 * The name of the map in the document of a session that has the tabs. The keys are the ids of their views. The web app
 * uses this too.
 */
export const TABS = "tabs";

/** What the id of the view for a file starts with. The path of the file comes after it. */
export const FILE_VIEW_PREFIX = "file:";

/** The same for a file outside of the worktree, with its whole path. The name of its document ends with the prefix too. */
export const EXTERNAL_VIEW_PREFIX = "external:";

/** What the id of the view for a buffer starts with. The name of its document ends with the whole id. */
export const BUFFER_VIEW_PREFIX = "buffer-";

/** What the id of the view for a query starts with. That of its data source comes after it, and then its own. */
export const QUERY_VIEW_PREFIX = "query-";

/** What the server knows about a tab, which is only a part of it. */
export interface TabName {
  /** For a buffer, and for a terminal or a query that was renamed. */
  name?: string;
  /** For a query, to tell it from the others that are open for the same data source. */
  number?: number;
}

/** The name of a query that has none of its own, which is that of its data source. */
export function toQueryTitle(source: string, number = 1) {
  return number > 1 ? `${source} ${number}` : source;
}
