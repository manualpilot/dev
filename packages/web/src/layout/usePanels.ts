import type { Doc } from "yjs";
import { useSharedMap } from "../useSharedDocument.ts";
import { findPositions } from "./positions.ts";
import { type IconView, SIDE_VIEWS, type Side } from "./views.tsx";

/** Where the icon of a view is. */
interface IconPlace {
  side: Side;
  position: number;
}

export type PanelName = Side | "bottom";

interface PanelState {
  open: boolean;
  /** The width in pixels, or the height of the bottom panel, also while the panel is closed. */
  size: number;
  /** The id of the view that a side panel shows while it is open. The bottom panel has tabs instead. */
  activeId?: string;
}

/** The views where they are at first, which is also where one is that was never moved. */
const DEFAULT_ICONS = (["left", "right"] as const).flatMap((side) =>
  SIDE_VIEWS[side].map((view, position) => ({ view, side, position })),
);

const DEFAULT_PANELS: Record<PanelName, PanelState> = {
  left: { open: true, size: 260, activeId: SIDE_VIEWS.left[0]?.id },
  right: { open: false, size: 300, activeId: SIDE_VIEWS.right[0]?.id },
  bottom: { open: true, size: 220 },
};

/**
 * Keeps the panels in the document of the session, and the icons of the side panels in the layout document, so that
 * every browser has the same ones, and every session the same icons. An icon can move from one side to the other.
 */
export function usePanels(layout: Doc, session: Doc) {
  // Each icon, and each property of a panel, is a key of its own. When two browsers change different ones at the
  // same time both changes stay, and when it is the same one the last change wins.
  const iconMap = layout.getMap<IconPlace>("icons");
  const panelMap = (name: PanelName) => session.getMap<PanelState[keyof PanelState]>(`${name}-panel`);

  const places = useSharedMap(iconMap);
  const saved: Record<PanelName, PanelState> = {
    left: { ...DEFAULT_PANELS.left, ...useSharedMap(panelMap("left")) },
    right: { ...DEFAULT_PANELS.right, ...useSharedMap(panelMap("right")) },
    bottom: { ...DEFAULT_PANELS.bottom, ...useSharedMap(panelMap("bottom")) },
  };

  // Places of views that are gone after an update are left out.
  const allIcons = DEFAULT_ICONS.map((icon) => ({ ...icon, ...places[icon.view.id] })).sort(
    (a, b) => a.position - b.position,
  );

  const toSidePanel = (side: Side) => {
    const icons = allIcons.filter((icon) => icon.side === side);
    const views: readonly IconView[] = icons.map(({ view }) => view);
    const { open, size, activeId } = saved[side];
    return {
      open,
      size,
      icons,
      /** In the order of their icons. */
      views,
      /** The view that the panel shows while it is open. There is none on a side without views. */
      active: views.find(({ id }) => id === activeId) ?? views[0],
    };
  };
  const panels = { left: toSidePanel("left"), right: toSidePanel("right"), bottom: saved.bottom };

  const update = (name: PanelName, changes: Partial<PanelState>) => {
    const map = panelMap(name);
    session.transact(() => {
      for (const [key, value] of Object.entries(changes)) {
        if (map.get(key) !== value) map.set(key, value);
      }
    });
  };

  const resetSize = (name: PanelName) => update(name, { open: true, size: DEFAULT_PANELS[name].size });

  /**
   * Puts a view in a place on a side, counted without the view itself. On another side than its own it becomes
   * the active one.
   */
  const moveIcon = (id: string, side: Side, index: number) => {
    const others = panels[side].icons
      .filter(({ view }) => view.id !== id)
      .map(({ view, position }) => ({ id: view.id, position }));
    layout.transact(() => {
      for (const { id: movedId, position } of findPositions(others, id, index)) {
        iconMap.set(movedId, { side, position });
      }
    });

    const from = side === "left" ? "right" : "left";
    const fromIndex = panels[from].views.findIndex((view) => view.id === id);
    if (fromIndex === -1) return;
    session.transact(() => {
      update(side, { activeId: id });
      if (panels[from].active?.id === id) {
        const neighbor = panels[from].views[fromIndex + 1] ?? panels[from].views[fromIndex - 1];
        update(from, { activeId: neighbor?.id });
      }
    });
  };

  return { panels, update, resetSize, moveIcon };
}
