import { randomId } from "@mantine/hooks";
import type { QueryId, SessionDocumentName } from "@manualpilot/mp-dev-server/documents";
import { QUERY_VIEW_PREFIX } from "@manualpilot/mp-dev-server/tabs";

/** Stands for a data source as a session has it, which is not always with the same data as in another one. */
export type SourceKey = `${SessionDocumentName}:${number}`;

/** The id of the view for a new query, which no other has, by the id of its data source. */
export function createQueryId(sourceId: number) {
  return randomId(`${QUERY_VIEW_PREFIX}${sourceId}-`) as QueryId;
}

/** The id of the data source that a view is for, if it is for a query. */
export function toDataSourceId(viewId: string) {
  if (!viewId.startsWith(QUERY_VIEW_PREFIX)) return;
  const id = /^([1-9]\d*)-\w+$/.exec(viewId.slice(QUERY_VIEW_PREFIX.length))?.[1];
  return id === undefined ? undefined : Number(id);
}

export function isQueryId(viewId: string): viewId is QueryId {
  return toDataSourceId(viewId) !== undefined;
}

/** Finds the session and the data source that a query is for, by the name of its document. */
export function parseQueryName(name: string) {
  const [session = "", viewId = ""] = name.split(":");
  const sourceId = toDataSourceId(viewId);
  return sourceId === undefined ? undefined : { session: session as SessionDocumentName, sourceId };
}
