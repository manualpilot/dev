import { createContext, useContext } from "react";
import type { TabArea, View } from "./views.tsx";

export interface TabAreas {
  /** The views that have a tab, in order. A view has a tab in one area at most. */
  open: Record<TabArea, readonly View[]>;
  /** The view that is showing. There is none in an area without tabs. */
  active: Record<TabArea, View | undefined>;
  select: (area: TabArea, id: string) => void;
  /** Opens a new tab at the end of the row and selects it. */
  add: (area: TabArea) => void;
  /** Shows a file in the main section, in the tab that it has, or else in a new one. */
  openFile: (path: string) => void;
  close: (id: string) => void;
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
