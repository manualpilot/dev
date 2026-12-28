import type { TerminalStatus } from "@manualpilot/mp-dev-server/terminal-status";
import { createContext, useContext } from "react";
import type { Area, TabArea, View } from "./views.tsx";

/** A view that is in an area, where it has a tab or an icon. */
export interface OpenView extends View {
  /** For a file with text that is not on the disk yet, and for every buffer. */
  isUnsaved?: boolean;
  /** Only a terminal has one. */
  status?: TerminalStatus;
}

export interface TabAreas {
  /** The views, in the order of their tabs or icons. A view is in one area at most. */
  open: Record<Area, readonly OpenView[]>;
  /** The view that is showing, or that would if the panel was open. There is none in an area without views. */
  active: Record<Area, OpenView | undefined>;
  select: (area: Area, id: string) => void;
  /** Opens a new terminal in a tab at the end of the row, and selects it. */
  addTerminal: (area: TabArea) => void;
  /** Opens a new buffer in a tab at the end of the main section, and selects it. */
  addBuffer: () => void;
  /** Shows a file in the main section, in the tab that it has, or else in a new one. */
  openFile: (path: string) => void;
  /** Gives the tab of a terminal or a buffer a name. Without one, a terminal has that of the program that runs. */
  rename: (id: string, name: string) => void;
  /** Puts a file in the place of a tab, which was for the buffer that it is from, or for the path that it had. */
  placeFile: (id: string, path: string) => void;
  /** For when a file or directory has another path now. The tabs of the files in it stay where they are. */
  moveFiles: (from: string, to: string) => void;
  /** Closes one or more tabs, in any area. The terminals end with them, and the buffers are deleted. */
  close: (...ids: string[]) => void;
  /** Closes the tab of a file, or those of all files in a directory. */
  closeFiles: (place: string) => void;
  /**
   * Puts a tab or an icon in a place in an area, counted without itself. In another area than its own it becomes the
   * active one. A tab is an icon in the bar of a side panel. The other icons only go from one bar to the other.
   */
  move: (id: string, area: Area, index: number) => void;
}

export const TabAreasContext = createContext<TabAreas | null>(null);

export function useTabAreas() {
  const areas = useContext(TabAreasContext);
  if (!areas) throw new Error("useTabAreas needs a TabAreasProvider around it");
  return areas;
}
