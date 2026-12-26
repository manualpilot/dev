import { type ReactNode, useEffect } from "react";
import type { Doc } from "yjs";
import { toFilePath, toFileViewId } from "../files/file-views.ts";
import { keepFiles } from "../files/open-files.ts";
import { useCurrentSession } from "../sessions/CurrentSession.tsx";
import { useSharedMap } from "../useSharedDocument.ts";
import { findPositions } from "./positions.ts";
import { type TabAreas, TabAreasContext } from "./useTabAreas.ts";
import { findTabView, TAB_VIEWS, type TabArea } from "./views.tsx";

/** Where the tab of a view is. */
interface TabPlace {
  area: TabArea;
  position: number;
}

/**
 * Keeps the tabs of the main section and the bottom panel, which can move from one to the other. They are in the
 * document of the session, so that they are the same wherever it is open. At first there are none.
 */
export function TabAreasProvider({ session, children }: { session: Doc; children: ReactNode }) {
  // The keys are the ids of the views that have a tab.
  const placeMap = session.getMap<TabPlace>("tabs");
  // The id of the view that each area shows.
  const activeMap = session.getMap<string>("active-tabs");
  const places = useSharedMap(placeMap);
  const activeIds = useSharedMap(activeMap);

  // Another window can close the tab of a file too.
  const { name } = useCurrentSession();
  useEffect(() => {
    const paths = Object.keys(places).flatMap((id) => toFilePath(id) ?? []);
    keepFiles(
      name,
      paths.map((path) => `${name}/${path}` as const),
    );
  }, [places, name]);

  const toTabs = (area: TabArea) =>
    Object.entries(places)
      .flatMap(([id, place]) => {
        // A saved view may be gone after an update.
        const view = place.area === area && findTabView(id);
        return view ? [{ ...view, position: place.position }] : [];
      })
      // Two browsers can open a tab in the same place. Those have to end up in the same order in both.
      .sort((a, b) => a.position - b.position || a.id.localeCompare(b.id));
  const open = { main: toTabs("main"), bottom: toTabs("bottom") };
  const active = {
    main: open.main.find(({ id }) => id === activeIds.main) ?? open.main[0],
    bottom: open.bottom.find(({ id }) => id === activeIds.bottom) ?? open.bottom[0],
  };

  const put = (id: string, area: TabArea, index: number) => {
    const others = open[area].filter((tab) => tab.id !== id);
    for (const { id: movedId, position } of findPositions(others, id, index)) {
      placeMap.set(movedId, { area, position });
    }
  };

  /** For a tab that leaves its area: if it was the active one, its neighbor takes over. */
  const passOn = (id: string, area: TabArea) => {
    if (active[area]?.id !== id) return;
    const index = open[area].findIndex((tab) => tab.id === id);
    const neighbor = open[area][index + 1] ?? open[area][index - 1];
    if (neighbor) activeMap.set(area, neighbor.id);
    else activeMap.delete(area);
  };

  const value: TabAreas = {
    open,
    active,
    select: (area, id) => {
      activeMap.set(area, id);
    },
    add: (area) => {
      const id = TAB_VIEWS[area].nextId([...open.main, ...open.bottom].map((tab) => tab.id));
      session.transact(() => {
        put(id, area, open[area].length);
        activeMap.set(area, id);
      });
    },
    openFile: (path) => {
      const id = toFileViewId(path);
      if (id === active.main?.id) return;
      const from = places[id]?.area;
      session.transact(() => {
        if (from !== "main") put(id, "main", open.main.length);
        if (from === "bottom") passOn(id, from);
        activeMap.set("main", id);
      });
    },
    close: (id) => {
      const area = places[id]?.area;
      if (!area) return;
      session.transact(() => {
        placeMap.delete(id);
        passOn(id, area);
      });
    },
    move: (id, area, index) => {
      const from = places[id]?.area;
      // Another browser can close a tab while it is dragged.
      if (!from) return;
      session.transact(() => {
        put(id, area, index);
        if (from === area) return;
        passOn(id, from);
        activeMap.set(area, id);
      });
    },
  };

  return <TabAreasContext value={value}>{children}</TabAreasContext>;
}
