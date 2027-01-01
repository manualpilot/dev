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
import { useSharedMap } from "../useSharedDocument.ts";
import { findPositions } from "./positions.ts";
import { usePanels } from "./usePanels.ts";
import { type OpenView, type QueryTab, type TabAreas, TabAreasContext } from "./useTabAreas.ts";
import {
  AREAS,
  type Area,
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
  children: ReactNode;
}

/**
 * Keeps the tabs, which can move between the main section and all panels. They are in the document of the session, so
 * that they are the same wherever it is open. The server puts the first one there. The other views of the side panels
 * have their places in the layout document, as those are the same in every session.
 */
export function TabAreasProvider({ layout, session, children }: TabAreasProviderProps) {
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

  // Another window can close the tab of a file too.
  const { name: sessionName, unsaved, terminals, shell, dataSources, sandbox } = useCurrentSession();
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
  const tabs = Object.entries(places).flatMap(([id, { area, position, name, number, language }]) => {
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
    return view ? [{ ...view, isUnsaved, language, status, area, position }] : [];
  });
  const toOpen = (area: Area) =>
    [...icons, ...tabs]
      .filter((view) => view.area === area)
      // Two browsers can open a tab in the same place. Those have to end up in the same order in both.
      .sort((a, b) => a.position - b.position || a.id.localeCompare(b.id));
  const open = {
    main: toOpen("main"),
    bottom: toOpen("bottom"),
    left: toOpen("left"),
    right: toOpen("right"),
  };

  const toActive = (area: Area) => {
    const activeId = isSide(area) ? (sides[area].activeId ?? SIDE_VIEWS[area][0]?.id) : activeIds[area];
    return open[area].find(({ id }) => id === activeId) ?? open[area][0];
  };
  const active = {
    main: toActive("main"),
    bottom: toActive("bottom"),
    left: toActive("left"),
    right: toActive("right"),
  };

  const shown = AREAS.flatMap((area) =>
    area === "main" || panels[area].open ? (active[area]?.id ?? []) : [],
  );

  /** Without an id, it is for an area that has no views left. */
  const activate = (area: Area, id: string | undefined) => {
    if (isSide(area)) sideMaps[area].set("activeId", id);
    else if (id === undefined) activeMap.delete(area);
    else activeMap.set(area, id);
  };

  /** Does the same for what the user picks in this window. */
  const select = (area: Area, id: string) => {
    activate(area, id);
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
  const passOn = (ids: readonly string[], area: Area) => {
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
      for (const area of AREAS) passOn(ids, area);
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
    const { area, position } = place;
    const newId = toFileViewId(path);
    placeMap.delete(id);
    placeMap.set(newId, { area, position });
    if (active[area]?.id === id) activate(area, newId);
  };

  /** Shows a view in the main section, in the tab that it has, or else in a new one. */
  const show = (id: string) => {
    if (id === active.main?.id) return;
    const from = places[id]?.area;
    session.transact(() => {
      if (from !== "main") put(id, "main", open.main.length);
      if (from && from !== "main") passOn([id], from);
      activate("main", id);
    });
  };

  /** Selects a view, and opens the panel that it is in. */
  const reveal = (id: string, area: Area) =>
    session.transact(() => {
      if (id !== active[area]?.id) select(area, id);
      if (area !== "main") updatePanel(area, { open: true });
    });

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
          put(id, area, index);
          if (from === area) return;
          passOn([id], from);
          select(area, id);
          if (isSide(area)) updatePanel(area, { open: true });
        }),
      );
    },
  };

  return (
    <TabAreasContext value={value}>
      <CodeNavigation />
      {children}
    </TabAreasContext>
  );
}
