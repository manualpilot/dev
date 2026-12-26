import { useLocalStorage } from "@mantine/hooks";
import { createContext, type ReactNode, useContext } from "react";
import { findTabView, TAB_VIEWS, type TabArea, type View } from "./views.tsx";

/** The ids of the views that have a tab, in order. A view has a tab in one area at most. */
type TabIds = Record<TabArea, readonly string[]>;

/** The id of the view that each area shows. An area without tabs has none. */
type ActiveIds = Partial<Record<TabArea, string>>;

interface SavedTabs {
  open: TabIds;
  active: ActiveIds;
}

const DEFAULT_TABS: SavedTabs = {
  open: { main: TAB_VIEWS.main.initialIds, bottom: TAB_VIEWS.bottom.initialIds },
  active: { main: TAB_VIEWS.main.initialIds[0], bottom: TAB_VIEWS.bottom.initialIds[0] },
};

interface TabAreas {
  /** The views that have a tab, in order. */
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

/** Keeps the tabs of the main section and the bottom panel, which can move from one to the other. */
export function TabAreasProvider({ children }: { children: ReactNode }) {
  const [saved, setSaved] = useLocalStorage<SavedTabs>({
    key: "develop:tab-areas",
    defaultValue: DEFAULT_TABS,
    getInitialValueInEffect: false,
    // Each window has its own tabs. Otherwise all of them would switch to the tab selected in one.
    sync: false,
  });

  // A saved view may be gone after an update.
  const open = {
    main: saved.open.main.flatMap((id) => findTabView(id) ?? []),
    bottom: saved.open.bottom.flatMap((id) => findTabView(id) ?? []),
  };
  const active = {
    main: open.main.find(({ id }) => id === saved.active.main) ?? open.main[0],
    bottom: open.bottom.find(({ id }) => id === saved.active.bottom) ?? open.bottom[0],
  };
  const ids: TabIds = { main: open.main.map(({ id }) => id), bottom: open.bottom.map(({ id }) => id) };

  const change = (nextIds: Partial<TabIds>, nextActive: ActiveIds) => {
    setSaved({
      open: { ...ids, ...nextIds },
      active: { main: active.main?.id, bottom: active.bottom?.id, ...nextActive },
    });
  };

  /** What changes in an area that loses a tab: if it was the active one, its neighbor takes over. */
  const without = (id: string) => {
    const area = ids.main.includes(id) ? "main" : "bottom";
    const index = ids[area].indexOf(id);
    const neighbor = ids[area][index + 1] ?? ids[area][index - 1];
    return {
      ids: { [area]: ids[area].toSpliced(index, 1) },
      active: id === active[area]?.id ? { [area]: neighbor } : {},
    };
  };

  const value: TabAreas = {
    open,
    active,
    select: (area, id) => change({}, { [area]: id }),
    add: (area) => {
      const id = TAB_VIEWS[area].nextId([...ids.main, ...ids.bottom]);
      change({ [area]: [...ids[area], id] }, { [area]: id });
    },
    close: (id) => {
      const rest = without(id);
      change(rest.ids, rest.active);
    },
    move: (id, area, index) => {
      const moved = { [area]: ids[area].filter((other) => other !== id).toSpliced(index, 0, id) };
      if (ids[area].includes(id)) {
        change(moved, {});
      } else {
        const rest = without(id);
        change({ ...rest.ids, ...moved }, { ...rest.active, [area]: id });
      }
    },
  };

  return <TabAreasContext value={value}>{children}</TabAreasContext>;
}
