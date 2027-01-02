import { flushSync } from "react-dom";
import { addSqlite, mayBeSqlite } from "../databases/data-source-actions.ts";
import { openAdded } from "../databases/object-nodes.ts";
import { useLatestTabAreas } from "../layout/useTabAreas.ts";
import { useCurrentSession } from "../sessions/CurrentSession.tsx";

/**
 * Returns a function that shows a file, by its path as in FileNode. It goes to the main section, unless its tab hovers. For
 * a database it shows a query, and adds it to the data sources for that. Returns the area that has it.
 */
export function useOpenFile() {
  const { name: session, doc } = useCurrentSession();
  const latestTabs = useLatestTabAreas();
  return async (path: string) => {
    const source = mayBeSqlite(path) ? await addSqlite(session, path) : undefined;
    // Something else can have such a name too.
    const isDatabase = typeof source === "object";
    if (isDatabase) openAdded(doc, source.id);
    return flushSync(() => {
      if (isDatabase) return latestTabs.current.openQuery(source.id).area;
      return latestTabs.current.openFile(path);
    });
  };
}
