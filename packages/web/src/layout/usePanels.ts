import type { Doc } from "yjs";
import { useSharedMap } from "../useSharedDocument.ts";
import type { Side } from "./views.tsx";

export type PanelName = Side | "bottom";

interface PanelState {
  open: boolean;
  /** The width in pixels, or the height of the bottom panel, also while the panel is closed. */
  size: number;
}

const DEFAULT_PANELS: Record<PanelName, PanelState> = {
  left: { open: true, size: 260 },
  right: { open: false, size: 300 },
  bottom: { open: true, size: 220 },
};

/** Keeps the panels in the document of the session, so that every browser has the same ones. */
export function usePanels(session: Doc) {
  // Each property of a panel is a key of its own. When two browsers change different ones at the same time both changes
  // stay, and when it is the same one the last change wins.
  const panelMap = (name: PanelName) => session.getMap<PanelState[keyof PanelState]>(`${name}-panel`);

  const panels: Record<PanelName, PanelState> = {
    left: { ...DEFAULT_PANELS.left, ...useSharedMap(panelMap("left")) },
    right: { ...DEFAULT_PANELS.right, ...useSharedMap(panelMap("right")) },
    bottom: { ...DEFAULT_PANELS.bottom, ...useSharedMap(panelMap("bottom")) },
  };

  const update = (name: PanelName, changes: Partial<PanelState>) => {
    const map = panelMap(name);
    session.transact(() => {
      for (const [key, value] of Object.entries(changes)) {
        if (map.get(key) !== value) map.set(key, value);
      }
    });
  };

  const resetSize = (name: PanelName) => update(name, { open: true, size: DEFAULT_PANELS[name].size });

  return { panels, update, resetSize };
}
