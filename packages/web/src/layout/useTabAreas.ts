import { createContext, useContext } from "react";
import type { TabArea, View } from "./views.tsx";

/** A view that has a tab. */
export interface TabView extends View {
  /** For a file with text that is not on the disk yet, and for every buffer. */
  isUnsaved?: boolean;
}

export interface TabAreas {
  /** The views that have a tab, in order. A view has a tab in one area at most. */
  open: Record<TabArea, readonly TabView[]>;
  /** The view that is showing. There is none in an area without tabs. */
  active: Record<TabArea, TabView | undefined>;
  select: (area: TabArea, id: string) => void;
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
   * Puts a tab in a place in an area, counted without the tab itself. In another area than its own it
   * becomes the active one.
   */
  move: (id: string, area: TabArea, index: number) => void;
}

export const TabAreasContext = createContext<TabAreas | null>(null);

export function useTabAreas() {
  const areas = useContext(TabAreasContext);
  if (!areas) throw new Error("useTabAreas needs a TabAreasProvider around it");
  return areas;
}
