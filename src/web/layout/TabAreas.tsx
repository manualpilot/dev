import { createContext, type ReactNode, useContext } from "react";
import type { Doc } from "yjs";
import { useSharedMap } from "../useSharedDocument.ts";
import { findPositions } from "./positions.ts";
import { findTabView, TAB_VIEWS, type TabArea, type View } from "./views.tsx";

/** Where the tab of a view is. */
interface TabPlace {
  area: TabArea;
  position: number;
}

interface TabAreas {
  /** The views that have a tab, in order. A view has a tab in one area at most. */
  open: Record<TabArea, readonly View[]>;
  /** The view that is showing. There is none in an area without tabs. */
  active: Record<TabArea, View | undefined>;
  select: (area: TabArea, id: string) => void;
  /** Opens a new tab at the end of the row and selects it. */
  add: (area: TabArea) => void;
  close: (id: string) => void;
  /**
   * Puts a tab in a place in an area, counted without the tab itself. In another area than its own it
   * becomes the active one.
   */
  move: (id: string, area: TabArea, index: number) => void;
}

const TabAreasContext = createContext<TabAreas | null>(null);

export function useTabAreas() {
  const areas = useContext(TabAreasContext);
  if (!areas) throw new Error("useTabAreas needs a TabAreasProvider around it");
  return areas;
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
