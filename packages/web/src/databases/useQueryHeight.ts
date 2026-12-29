import type { QueryId } from "@manualpilot/mp-dev-server/documents";
import type { Doc } from "yjs";
import { useSharedMap } from "../useSharedDocument.ts";

/** In pixels. The text has room for one line at first, and never has less. */
export const LINE_HEIGHT = 20;
export const PADDING = 6;
export const MIN_HEIGHT = LINE_HEIGHT + 2 * PADDING;

/** The name of the map in the document of the session that has the heights, by the ids of the queries. */
export const QUERY_HEIGHTS = "query-heights";

/** Keeps the height of the text of a query in the document of the session, as that of the panels. */
export function useQueryHeight(session: Doc, id: QueryId) {
  const map = session.getMap<number>(QUERY_HEIGHTS);
  return {
    height: useSharedMap(map)[id] ?? MIN_HEIGHT,
    setHeight: (height: number) => {
      if (map.get(id) !== height) map.set(id, height);
    },
    reset: () => map.delete(id),
  };
}
