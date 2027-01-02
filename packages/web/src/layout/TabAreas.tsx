import { randomId } from "@mantine/hooks";
import { TABS, type TabName, toQueryTitle } from "@manualpilot/mp-dev-server/tabs";
import { type ReactNode, useEffect } from "react";
import type { Doc } from "yjs";
import { keepQueries } from "../databases/queries.ts";
import { createQueryId, isQueryId, toDataSourceId } from "../databases/query-views.ts";
import { keepRecent, markRecent, pickRecent } from "../databases/recent-queries.ts";
import { QUERY_HEIGHTS } from "../databases/useQueryHeight.ts";
import {
  createBufferId,
  isBufferId,
  nameBuffer,
  toExternalPath,
  toExternalViewId,
  toFilePath,
  toFileViewId,
  toTextName,
} from "../files/file-views.ts";
import { keepFiles } from "../files/open-files.ts";
import { isInPlace, movePath } from "../files/paths.ts";
import { CodeNavigation } from "../language-servers/CodeNavigation.tsx";
import { needsUser, SANDBOX_VIEW } from "../sandbox/status.ts";
import { forgetSearch, SEARCH_RESULTS_VIEW } from "../search/searches.ts";
import { useCurrentSession } from "../sessions/CurrentSession.tsx";
import { type Awareness, useSharedMap } from "../useSharedDocument.ts";
import { useWorkspaces } from "../workspaces/WorkspacesProvider.tsx";
import type { Box, Hovering } from "./hovering.ts";
import { usePopOuts } from "./pop-out.ts";
import { findPositions } from "./positions.ts";
import { usePanels } from "./usePanels.ts";
import { type OpenView, type QueryTab, type TabAreas, TabAreasContext } from "./useTabAreas.ts";
import {
  AREAS,
  type Area,
  DOCK_AREAS,
  type DockArea,
  findTabView,
  isSide,
  nextTerminalId,
  SIDE_VIEWS,
  SIDES,
  type Side,
} from "./views.tsx";

/** Where a tab is. On a side it is an icon. */
interface TabPlace extends TabName {
  area: Area;
  position: number;
  /** The one that was picked for a buffer. */
  language?: string;
  /** Only there while it hovers. */
  hovering?: Hovering;
}

/** Where the icon is of a view that the side panels have at first. */
interface IconPlace {
  side: Side;
  position: number;
}

/** The views of the side panels where they are at first, which is also where one is that was never moved. */
const DEFAULT_ICONS = SIDES.flatMap((side) =>
  SIDE_VIEWS[side].map((view, position) => ({ view, side, position })),
);

interface TabAreasProviderProps {
  layout: Doc;
  session: Doc;
  /** What the windows that have the session open tell each other. */
  awareness: Awareness | null;
  children: ReactNode;
}

/**
 * Keeps the tabs, which can move between the main section and all panels, or hover on top of those. They are in the
 * document of the session, so that they are the same wherever it is open. The server puts the first one there. The other
 * views of the side panels have their places in the layout document, as those are the same in every session.
 */
export function TabAreasProvider({ layout, session, awareness, children }: TabAreasProviderProps) {
  // The keys are the ids of the views. Each one is a key of its own: when two browsers change different ones at the same
  // time both changes stay, and when it is the same one the last change wins.
  const placeMap = session.getMap<TabPlace>(TABS);
  const iconMap = layout.getMap<IconPlace>("icons");
  // The id of the view that each area shows. A side has it with the rest of its panel.
  const activeMap = session.getMap<string>("active-tabs");
  const sideMaps = { left: session.getMap("left-panel"), right: session.getMap("right-panel") };
  const places = useSharedMap(placeMap);
  const iconPlaces = useSharedMap(iconMap);
  const activeIds = useSharedMap(activeMap);
  const sides = { left: useSharedMap(sideMaps.left), right: useSharedMap(sideMaps.right) };
  const heightMap = session.getMap<number>(QUERY_HEIGHTS);
  const { panels, update: updatePanel } = usePanels(session);
  const workspace = useWorkspaces().current.name;

  // Another window can close the tab of a file too.
  const { name: sessionName, unsaved, terminals, shell, dataSources, sandbox } = useCurrentSession();
  const popOuts = usePopOuts(awareness, workspace, sessionName);
  useEffect(() => {
    const names = Object.keys(places).flatMap((id) => toTextName(sessionName, id) ?? []);
    keepFiles(sessionName, names);
    keepQueries(sessionName, names);
    keepRecent(sessionName, names);
    if (!(SEARCH_RESULTS_VIEW in places)) forgetSearch(sessionName);
  }, [places, sessionName]);

  // Places of views that are gone after an update are left out.
  const icons = DEFAULT_ICONS.flatMap(({ view, ...place }) => {
    const { side, position } = iconPlaces[view.id] ?? place;
    const icon = { ...view, area: side, position };
    if (view.id !== SANDBOX_VIEW) return [icon];
    return sandbox ? [{ ...icon, needsUser: needsUser(sandbox) }] : [];
  });
  const tabs = Object.entries(places).flatMap(([id, place]) => {
    const { area, position, name, number, language } = place;
    const sourceId = toDataSourceId(id);
    const source = dataSources?.find((source) => source.id === sourceId);
    // Another window can have removed it, or it is not known yet.
    if (sourceId !== undefined && !source) return [];
    const hasOwnName = id === SEARCH_RESULTS_VIEW || toExternalPath(id) !== undefined;
    const terminalName = hasOwnName ? undefined : (terminals?.[id]?.program ?? shell);
    const defaultName = source ? toQueryTitle(source.name, number) : terminalName;
    const view = findTabView(id, name ?? defaultName, language);
    const path = toFilePath(id);
    const isUnsaved = path === undefined ? isBufferId(id) : unsaved.includes(path);
    const status = view?.kind === "Terminal" ? (terminals?.[id]?.status ?? "idle") : undefined;
    const hovering = place.hovering && {
      ...place.hovering,
      isPoppedOut: popOuts.keys.includes(place.hovering.key),
    };
    return view ? [{ ...view, isUnsaved, language, status, hovering, area, position }] : [];
  });
  const views: (OpenView & { area: Area; position: number })[] = [...icons, ...tabs];
  const toOpen = (area: Area) =>
    views
      .filter((view) => view.area === area)
      // Two browsers can open a tab in the same place. Those have to end up in the same order in both.
      .sort((a, b) => a.position - b.position || a.id.localeCompare(b.id));
  const open = {
    main: toOpen("main"),
    bottom: toOpen("bottom"),
    left: toOpen("left"),
    right: toOpen("right"),
    hovering: toOpen("hovering"),
  };

  const toLevel = ({ hovering }: OpenView) => hovering?.level ?? 0;
  const topLevel = Math.max(0, ...open.hovering.map(toLevel));
  const isInPage = ({ hovering }: OpenView) => !hovering?.isMinimized && !hovering?.isPoppedOut;

  const toActive = (area: DockArea) => {
    const activeId = isSide(area) ? (sides[area].activeId ?? SIDE_VIEWS[area][0]?.id) : activeIds[area];
    return open[area].find(({ id }) => id === activeId) ?? open[area][0];
  };
  const active = {
    main: toActive("main"),
    bottom: toActive("bottom"),
    left: toActive("left"),
    right: toActive("right"),
    hovering: open.hovering.filter(isInPage).toSorted((a, b) => toLevel(b) - toLevel(a))[0],
  };

  const shown = [
    ...DOCK_AREAS.flatMap((area) => (area === "main" || panels[area].open ? (active[area]?.id ?? []) : [])),
    ...open.hovering.flatMap((tab) => (isInPage(tab) || tab.hovering?.isPoppedOut ? tab.id : [])),
  ];

  const changeHovering = (id: string, changes: Partial<Hovering>) => {
    // As it is now, since one click can change more than one thing.
    const place = placeMap.get(id);
    if (place?.hovering) placeMap.set(id, { ...place, hovering: { ...place.hovering, ...changes } });
  };

  /** Without an id, it is for an area that has no views left. */
  const activate = (area: DockArea, id: string | undefined) => {
    if (isSide(area)) sideMaps[area].set("activeId", id);
    else if (id === undefined) activeMap.delete(area);
    else activeMap.set(area, id);
  };

  /** Does the same for what the user picks in this window. */
  const select = (area: Area, id: string) => {
    if (area !== "hovering") activate(area, id);
    else if (id !== active.hovering?.id) changeHovering(id, { isMinimized: false, level: topLevel + 1 });
    if (isQueryId(id)) markRecent(`${sessionName}:${id}`);
  };

  const put = (id: string, area: Area, index: number, place: Partial<TabPlace> | undefined = places[id]) => {
    const others = open[area].filter((view) => view.id !== id);
    for (const { id: movedId, position } of findPositions(others, id, index)) {
      const isIcon = icons.some((icon) => icon.id === movedId);
      if (!isIcon) placeMap.set(movedId, { ...(movedId === id ? place : places[movedId]), area, position });
      else if (isSide(area)) iconMap.set(movedId, { side: area, position });
    }
  };

  const add = (id: string, area: Area, place?: TabName) =>
    session.transact(() => {
      put(id, area, open[area].length, place);
      select(area, id);
    });

  /** For views that leave their area: if one of them was the active one, the nearest one that stays takes over. */
  const passOn = (ids: readonly string[], area: DockArea) => {
    const index = open[area].findIndex(({ id }) => id === active[area]?.id && ids.includes(id));
    if (index === -1) return;
    const stays = ({ id }: OpenView) => !ids.includes(id);
    const neighbor = open[area].slice(index).find(stays) ?? open[area].slice(0, index).findLast(stays);
    activate(area, neighbor?.id);
  };

  const closeTabs = (ids: readonly string[]) =>
    session.transact(() => {
      for (const id of ids) {
        placeMap.delete(id);
        heightMap.delete(id);
      }
      for (const area of DOCK_AREAS) passOn(ids, area);
    });

  /** The ids of the tabs for a file, or for all files in a directory. */
  const findFileTabs = (place: string) =>
    Object.keys(places).filter((id) => {
      const path = toFilePath(id);
      return path !== undefined && isInPlace(path, place);
    });

  /** The ids of the tabs with a query for a data source. */
  const findQueries = (sourceId: number) =>
    Object.keys(places).filter((id) => toDataSourceId(id) === sourceId);

  /** Puts the tab of a file with another path in the place of one. */
  const replaceTab = (id: string, path: string) => {
    const place = places[id];
    if (!place) return;
    const { area, position, hovering } = place;
    const newId = toFileViewId(path);
    placeMap.delete(id);
    placeMap.set(newId, hovering ? { area, position, hovering } : { area, position });
    if (area !== "hovering" && active[area]?.id === id) activate(area, newId);
  };

  /** Has a tab hover, in front of the others. Without an index, it stays where it is in the bottom bar, or goes last. */
  const startHovering = (id: string, box: Box, key: string, index?: number) => {
    const place = places[id];
    if (!place) return;
    const { area: from } = place;
    const { x, y, width, height } = box;
    const level = topLevel + 1;
    const hovering = { key, x, y, width, height, level, isMaximized: false, isMinimized: false };
    session.transact(() => {
      if (from === "hovering" && index === undefined) placeMap.set(id, { ...place, hovering });
      else put(id, "hovering", index ?? open.hovering.length, { ...place, hovering });
      if (from !== "hovering") passOn([id], from);
      if (isQueryId(id)) markRecent(`${sessionName}:${id}`);
    });
  };

  /** Selects a view, and opens the panel that it is in, or goes to the window that it has. */
  const reveal = (id: string, area: Area) => {
    const hovering = open.hovering.find((tab) => tab.id === id)?.hovering;
    if (hovering?.isPoppedOut) return void popOuts.show(hovering);
    session.transact(() => {
      if (id !== active[area]?.id) select(area, id);
      if (area !== "main" && area !== "hovering") updatePanel(area, { open: true });
    });
  };

  /**
   * Shows a view in the main section, in the tab that it has, or else in a new one. One that hovers goes on with that.
   * Returns the area that has it.
   */
  const show = (id: string): Area => {
    const from = places[id]?.area;
    if (from === "hovering") {
      reveal(id, from);
      return from;
    }
    if (id === active.main?.id) return "main";
    session.transact(() => {
      if (from !== "main") put(id, "main", open.main.length);
      if (from && from !== "main") passOn([id], from);
      activate("main", id);
    });
    return "main";
  };

  const addQuery = (sourceId: number): QueryTab => {
    const id = createQueryId(sourceId);
    const numbers = findQueries(sourceId).map((id) => places[id]?.number);
    let number = 1;
    while (numbers.includes(number)) number++;
    add(id, "main", { number });
    return { id, area: "main" };
  };

  const openQuery = (sourceId: number) => {
    const queries = AREAS.flatMap((area) =>
      open[area].flatMap(({ id }): QueryTab[] =>
        isQueryId(id) && toDataSourceId(id) === sourceId ? [{ id, area }] : [],
      ),
    );
    const showing = queries.filter(({ id }) => shown.includes(id));
    const query = pickRecent(sessionName, showing.length > 0 ? showing : queries);
    if (!query) return addQuery(sourceId);
    const { id, area } = query;
    reveal(id, area);
    return query;
  };

  const value: TabAreas = {
    open,
    active,
    shown,
    select,
    reveal,
    addTerminal: (area) => add(nextTerminalId(Object.keys(places)), area),
    addBuffer: () => add(createBufferId(), "main", { name: nameBuffer(new Date()) }),
    openFile: (path) => show(toFileViewId(path)),
    openExternal: (path) => show(toExternalViewId(path)),
    addQuery,
    openQuery,
    showSearchResults: () => {
      const area = places[SEARCH_RESULTS_VIEW]?.area;
      if (area) reveal(SEARCH_RESULTS_VIEW, area);
      else add(SEARCH_RESULTS_VIEW, "main");
    },
    showIcon: (id) => {
      const area = icons.find((icon) => icon.id === id)?.area;
      if (area) reveal(id, area);
    },
    rename: (id, name) => {
      const place = places[id];
      if (!place) return;
      const { name: _, ...unnamed } = place;
      placeMap.set(id, name ? { ...unnamed, name } : unnamed);
    },
    setLanguage: (id, language) => {
      const place = places[id];
      if (!place) return;
      const { language: _, ...others } = place;
      placeMap.set(id, language === undefined ? others : { ...others, language });
    },
    placeFile: (id, path) => session.transact(() => replaceTab(id, path)),
    moveFiles: (from, to) =>
      session.transact(() => {
        for (const id of findFileTabs(from)) replaceTab(id, movePath(toFilePath(id) ?? "", from, to));
      }),
    close: (...ids) => closeTabs(ids),
    closeFiles: (place) => closeTabs(findFileTabs(place)),
    closeQueries: (sourceId) => closeTabs(findQueries(sourceId)),
    move: (id, area, index) => {
      const from = [...icons, ...tabs].find((view) => view.id === id)?.area;
      // Another browser can close a tab while it is dragged.
      if (!from) return;
      layout.transact(() =>
        session.transact(() => {
          const { hovering, ...place } = places[id] ?? {};
          put(id, area, index, area === "hovering" ? { ...place, hovering } : place);
          if (from === area) return;
          if (from !== "hovering") passOn([id], from);
          if (area !== "hovering") select(area, id);
          if (isSide(area)) updatePanel(area, { open: true });
        }),
      );
    },
    hover: (id, box, index) => {
      const key = places[id]?.hovering?.key;
      // A window that it has closes once there is no tab with its key anymore.
      const isFree = key !== undefined && !popOuts.keys.includes(key);
      startHovering(id, box, isFree ? key : randomId(), index);
    },
    popOut: (id, at, box) => {
      const place = places[id];
      // Another browser can close a tab while it is dragged.
      if (!place) return false;
      if (place.hovering) return popOuts.show(place.hovering, at);
      const key = randomId();
      if (!box || !popOuts.show({ ...box, key }, at)) return false;
      startHovering(id, box, key);
      return true;
    },
    changeHovering,
  };

  return (
    <TabAreasContext value={value}>
      <CodeNavigation />
      {children}
    </TabAreasContext>
  );
}
