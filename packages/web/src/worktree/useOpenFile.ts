import { flushSync } from "react-dom";
import { addSqlite, mayBeSqlite } from "../databases/data-source-actions.ts";
import { useLatestTabAreas } from "../layout/useTabAreas.ts";
import { useCurrentSession } from "../sessions/CurrentSession.tsx";

/**
 * Returns a function that shows a file in the main section, by its path as in FileNode. For a database it shows a query,
 * and adds it to the data sources for that. Returns the area that has it.
 */
export function useOpenFile() {
  const { name: session } = useCurrentSession();
  const latestTabs = useLatestTabAreas();
  return async (path: string) => {
    const source = mayBeSqlite(path) ? await addSqlite(session, path) : undefined;
    return flushSync(() => {
      // Something else can have such a name too.
      if (typeof source === "object") return latestTabs.current.openQuery(source.id).area;
      latestTabs.current.openFile(path);
      return "main";
    });
  };
}
