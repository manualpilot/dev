import type { QueryId } from "@manualpilot/mp-dev-server/documents";
import type { Doc } from "yjs";
import { useSharedMap } from "../useSharedDocument.ts";

/** In pixels. */
export const PADDING = 6;

/** The height of a line in pixels, with text of this size. */
export function findLineHeight(fontSize: number) {
  return Math.round((fontSize * 10) / 7);
}

/** The name of the map in the document of the session that has the heights, by the ids of the queries. */
export const QUERY_HEIGHTS = "query-heights";

/**
 * Keeps the height of the text of a query in the document of the session, as that of the panels. It has room for one line
 * at first, and never has less.
 */
export function useQueryHeight(session: Doc, id: QueryId, lineHeight: number) {
  const map = session.getMap<number>(QUERY_HEIGHTS);
  const minHeight = lineHeight + 2 * PADDING;
  return {
    minHeight,
    height: Math.max(useSharedMap(map)[id] ?? 0, minHeight),
    setHeight: (height: number) => {
      if (map.get(id) !== height) map.set(id, height);
    },
    reset: () => map.delete(id),
  };
}
