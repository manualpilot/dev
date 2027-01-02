import type { QueryId } from "@manualpilot/mp-dev-server/documents";
import type { TerminalStatus } from "@manualpilot/mp-dev-server/terminal-status";
import { createContext, useContext, useLayoutEffect, useRef } from "react";
import type { Box, Hovering } from "./hovering.ts";
import type { Point } from "./view-landing.ts";
import type { Area, TabArea, View } from "./views.tsx";

/** A view that is in an area, where it has a tab or an icon. */
export interface OpenView extends View {
  /** For a file with text that is not on the disk yet, and for every buffer. */
  isUnsaved?: boolean;
  /** The one that was picked for a buffer, if any. */
  language?: string;
  /** Only a terminal has one. */
  status?: TerminalStatus;
  /** Whether something in it waits for the user. A terminal has that in its status. */
  needsUser?: boolean;
  /** Only a tab that hovers has this. */
  hovering?: Hovering & {
    /** Whether it has a window of its own, in any browser. The page does not show it then. */
    isPoppedOut: boolean;
  };
}

/** Where the tab of a query is. */
export interface QueryTab {
  id: QueryId;
  area: Area;
}

export interface TabAreas {
  /** The views, in the order of their tabs or icons. A view is in one area at most. */
  open: Record<Area, readonly OpenView[]>;
  /**
   * The view that is showing, or that would if the panel was open. There is none in an area without views. Of the hovering
   * tabs that show, it is the one in front.
   */
  active: Record<Area, OpenView | undefined>;
  /**
   * The ids of the views that are showing, which leaves out those of closed panels and minimized tabs. That of the main
   * section is first.
   */
  shown: readonly string[];
  /** Makes a view the active one of its area. A hovering tab shows again for that, and comes to the front. */
  select: (area: Area, id: string) => void;
  /** Does the same, and opens the panel that it is in, or goes to the window that it has. */
  reveal: (id: string, area: Area) => void;
  /** Opens a new terminal in a tab at the end of the row, and selects it. */
  addTerminal: (area: TabArea) => void;
  /** Opens a new buffer in a tab at the end of the main section, and selects it. */
  addBuffer: () => void;
  /**
   * Shows a file in the main section, in the tab that it has, or else in a new one. A tab that hovers goes on with that.
   * Returns the area that has it.
   */
  openFile: (path: string) => Area;
  /** The same for a file outside of the worktree, by its whole path. */
  openExternal: (path: string) => Area;
  /** Opens a new query for a data source, by the id of that, in a tab at the end of the main section, and selects it. */
  addQuery: (sourceId: number) => QueryTab;
  /**
   * Shows a query for a data source, wherever its tab is. If there are more, those that are showing come first, and then
   * the one that had the focus last. If there is none, it opens a new one.
   */
  openQuery: (sourceId: number) => QueryTab;
  /** Shows the results of the last search, in the tab that they have, or else in a new one in the main section. */
  showSearchResults: () => void;
  /** Shows one of the views that the side panels have at first, wherever its icon is. */
  showIcon: (id: string) => void;
  /**
   * Gives the tab of a terminal, a buffer or a query a name. Without one, a terminal has that of the program that runs,
   * and a query that of its data source.
   */
  rename: (id: string, name: string) => void;
  /** Picks the language of a buffer, or none. */
  setLanguage: (id: string, language: string | undefined) => void;
  /** Puts a file in the place of a tab, which was for the buffer that it is from, or for the path that it had. */
  placeFile: (id: string, path: string) => void;
  /** For when a file or directory has another path now. The tabs of the files in it stay where they are. */
  moveFiles: (from: string, to: string) => void;
  /** Closes one or more tabs, in any area. The terminals end with them, and the buffers and queries are deleted. */
  close: (...ids: string[]) => void;
  /** Closes the tab of a file, or those of all files in a directory. */
  closeFiles: (place: string) => void;
  /** Closes the tabs of all queries for a data source. */
  closeQueries: (sourceId: number) => void;
  /**
   * Puts a tab or an icon in a place in an area, counted without itself. In another area than its own it becomes the
   * active one, and a side panel that is closed opens for it. A tab is an icon in the bar of a side panel. The other
   * icons only go from one bar to the other. In the bottom bar, this is only for a tab that hovers already.
   */
  move: (id: string, area: Area, index: number) => void;
  /**
   * Has a tab hover, in front of the others. Without an index, it goes to the end of the bottom bar, or stays where it is
   * there. One that has a window of its own comes back from that.
   */
  hover: (id: string, box: Box, index?: number) => void;
  /**
   * Gives a tab a window of its own, at a point on the screen if there is one, or goes to the one that it has. Once that
   * closes, the tab hovers. One that does not hover yet needs the box for that. Returns whether the browser lets it.
   */
  popOut: (id: string, at?: Point, box?: Box) => boolean;
  /** Changes how a hovering tab shows. */
  changeHovering: (id: string, changes: Partial<Box & Pick<Hovering, "isMaximized" | "isMinimized">>) => void;
}

export const TabAreasContext = createContext<TabAreas | null>(null);

export function useTabAreas() {
  const areas = useContext(TabAreasContext);
  if (!areas) throw new Error("useTabAreas needs a TabAreasProvider around it");
  return areas;
}

/** Does the same for what waits for the server, and goes on with the tabs as they are by then. */
export function useLatestTabAreas() {
  const areas = useTabAreas();
  const latest = useRef(areas);
  useLayoutEffect(() => {
    latest.current = areas;
  });
  return latest;
}
