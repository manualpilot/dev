import { TABS } from "@manualpilot/mp-dev-server/tabs";
import { type ReactNode, useEffect } from "react";
import type { Doc } from "yjs";
import {
  createBufferId,
  isBufferId,
  nameBuffer,
  toFilePath,
  toFileViewId,
  toTextName,
} from "../files/file-views.ts";
import { keepFiles } from "../files/open-files.ts";
import { isInPlace, movePath } from "../files/paths.ts";
import { useCurrentSession } from "../sessions/CurrentSession.tsx";
import { useSharedMap } from "../useSharedDocument.ts";
import { findPositions } from "./positions.ts";
import { type TabAreas, TabAreasContext, type TabView } from "./useTabAreas.ts";
import { findTabView, nextTerminalId, type TabArea } from "./views.tsx";

/** Where the tab of a view is. */
interface TabPlace {
  area: TabArea;
  position: number;
  /** For a buffer, and for a terminal that was renamed. The server uses this too. */
  name?: string;
}

/**
 * Keeps the tabs of the main section and the bottom panel, which can move from one to the other. They are in the
 * document of the session, so that they are the same wherever it is open. The server puts the first one there.
 */
export function TabAreasProvider({ session, children }: { session: Doc; children: ReactNode }) {
  // The keys are the ids of the views that have a tab.
  const placeMap = session.getMap<TabPlace>(TABS);
  // The id of the view that each area shows.
  const activeMap = session.getMap<string>("active-tabs");
  const places = useSharedMap(placeMap);
  const activeIds = useSharedMap(activeMap);

  // Another window can close the tab of a file too.
  const { name, unsaved, programs, shell } = useCurrentSession();
  useEffect(() => {
    keepFiles(
      name,
      Object.keys(places).flatMap((id) => toTextName(name, id) ?? []),
    );
  }, [places, name]);

  const toTabs = (area: TabArea) =>
    Object.entries(places)
      .flatMap(([id, place]) => {
        // A saved view may be gone after an update.
        const view = place.area === area && findTabView(id, place.name ?? programs?.[id] ?? shell);
        const path = toFilePath(id);
        const isUnsaved = path === undefined ? isBufferId(id) : unsaved.includes(path);
        return view ? [{ ...view, isUnsaved, position: place.position }] : [];
      })
      // Two browsers can open a tab in the same place. Those have to end up in the same order in both.
      .sort((a, b) => a.position - b.position || a.id.localeCompare(b.id));
  const open = { main: toTabs("main"), bottom: toTabs("bottom") };
  const active = {
    main: open.main.find(({ id }) => id === activeIds.main) ?? open.main[0],
    bottom: open.bottom.find(({ id }) => id === activeIds.bottom) ?? open.bottom[0],
  };

  const activate = (area: TabArea, id: string) => void activeMap.set(area, id);

  const put = (
    id: string,
    area: TabArea,
    index: number,
    place: Partial<TabPlace> | undefined = places[id],
  ) => {
    const others = open[area].filter((tab) => tab.id !== id);
    for (const { id: movedId, position } of findPositions(others, id, index)) {
      placeMap.set(movedId, { ...(movedId === id ? place : places[movedId]), area, position });
    }
  };

  const add = (id: string, area: TabArea, place?: Pick<TabPlace, "name">) =>
    session.transact(() => {
      put(id, area, open[area].length, place);
      activate(area, id);
    });

  /** For tabs that leave their area: if one of them was the active one, the nearest one that stays takes over. */
  const passOn = (ids: readonly string[], area: TabArea) => {
    const index = open[area].findIndex(({ id }) => id === active[area]?.id && ids.includes(id));
    if (index === -1) return;
    const stays = ({ id }: TabView) => !ids.includes(id);
    const neighbor = open[area].slice(index).find(stays) ?? open[area].slice(0, index).findLast(stays);
    if (neighbor) activeMap.set(area, neighbor.id);
    else activeMap.delete(area);
  };

  const closeTabs = (ids: readonly string[]) =>
    session.transact(() => {
      for (const id of ids) placeMap.delete(id);
      for (const area of ["main", "bottom"] as const) passOn(ids, area);
    });

  /** The ids of the tabs for a file, or for all files in a directory. */
  const findFileTabs = (place: string) =>
    Object.keys(places).filter((id) => {
      const path = toFilePath(id);
      return path !== undefined && isInPlace(path, place);
    });

  /** Puts the tab of a file with another path in the place of one. */
  const replaceTab = (id: string, path: string) => {
    const place = places[id];
    if (!place) return;
    const { area, position } = place;
    const newId = toFileViewId(path);
    placeMap.delete(id);
    placeMap.set(newId, { area, position });
    if (active[area]?.id === id) activate(area, newId);
  };

  const value: TabAreas = {
    open,
    active,
    select: activate,
    addTerminal: (area) => add(nextTerminalId([...open.main, ...open.bottom].map(({ id }) => id)), area),
    addBuffer: () => add(createBufferId(), "main", { name: nameBuffer(new Date()) }),
    openFile: (path) => {
      const id = toFileViewId(path);
      if (id === active.main?.id) return;
      const from = places[id]?.area;
      session.transact(() => {
        if (from !== "main") put(id, "main", open.main.length);
        if (from === "bottom") passOn([id], from);
        activate("main", id);
      });
    },
    rename: (id, name) => {
      const place = places[id];
      if (!place) return;
      const { name: _, ...unnamed } = place;
      placeMap.set(id, name ? { ...unnamed, name } : unnamed);
    },
    placeFile: (id, path) => session.transact(() => replaceTab(id, path)),
    moveFiles: (from, to) =>
      session.transact(() => {
        for (const id of findFileTabs(from)) replaceTab(id, movePath(toFilePath(id) ?? "", from, to));
      }),
    close: (...ids) => closeTabs(ids),
    closeFiles: (place) => closeTabs(findFileTabs(place)),
    move: (id, area, index) => {
      const from = places[id]?.area;
      // Another browser can close a tab while it is dragged.
      if (!from) return;
      session.transact(() => {
        put(id, area, index);
        if (from === area) return;
        passOn([id], from);
        activate(area, id);
      });
    },
  };

  return <TabAreasContext value={value}>{children}</TabAreasContext>;
}
