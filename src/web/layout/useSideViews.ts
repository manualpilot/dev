import { useLocalStorage } from "@mantine/hooks";
import { type IconView, SIDE_VIEWS, type Side } from "./views.tsx";

interface SavedSideViews {
  /** The ids of the views on each side, in the order of their icons. Every view is on one side. */
  order: Record<Side, readonly string[]>;
  /** The id of the view that each panel shows while it is open. A side without views has none. */
  active: Partial<Record<Side, string>>;
}

const DEFAULT_SIDE_VIEWS: SavedSideViews = {
  order: { left: SIDE_VIEWS.left.map(({ id }) => id), right: SIDE_VIEWS.right.map(({ id }) => id) },
  active: { left: SIDE_VIEWS.left[0]?.id, right: SIDE_VIEWS.right[0]?.id },
};

/** Keeps the views of the left and right panels, which can move from one to the other. */
export function useSideViews() {
  const [saved, setSaved] = useLocalStorage<SavedSideViews>({
    key: "develop:side-views",
    defaultValue: DEFAULT_SIDE_VIEWS,
    getInitialValueInEffect: false,
  });

  const views = arrange(saved.order);
  const active = {
    left: views.left.find(({ id }) => id === saved.active.left) ?? views.left[0],
    right: views.right.find(({ id }) => id === saved.active.right) ?? views.right[0],
  };
  const order = { left: views.left.map(({ id }) => id), right: views.right.map(({ id }) => id) };
  const activeIds = { left: active.left?.id, right: active.right?.id };

  return {
    /** The views on each side, in the order of their icons. */
    views,
    /** The view that each panel shows while it is open. There is none on a side without views. */
    active,
    select: (side: Side, id: string) => setSaved({ order, active: { ...activeIds, [side]: id } }),
    /**
     * Puts a view in a place on a side, counted without the view itself. On another side than its own it
     * becomes the active one.
     */
    move: (id: string, side: Side, index: number) => {
      const moved = order[side].filter((other) => other !== id).toSpliced(index, 0, id);
      if (order[side].includes(id)) {
        setSaved({ order: { ...order, [side]: moved }, active: activeIds });
        return;
      }
      const from = side === "left" ? "right" : "left";
      const fromIndex = order[from].indexOf(id);
      const neighbor = order[from][fromIndex + 1] ?? order[from][fromIndex - 1];
      setSaved({
        order: { ...order, [from]: order[from].toSpliced(fromIndex, 1), [side]: moved },
        active: { ...activeIds, ...(id === activeIds[from] && { [from]: neighbor }), [side]: id },
      });
    },
  };
}

/**
 * Finds the views for a saved order. After an update some may be gone, and new ones are not in it yet: those
 * go last on the side where they are by default.
 */
function arrange(order: SavedSideViews["order"]): Record<Side, readonly IconView[]> {
  const all = [...SIDE_VIEWS.left, ...SIDE_VIEWS.right];
  const savedIds = [...order.left, ...order.right];
  const viewsOn = (side: Side) => [
    ...order[side].flatMap((id) => all.find((view) => view.id === id) ?? []),
    ...SIDE_VIEWS[side].filter(({ id }) => !savedIds.includes(id)),
  ];
  return { left: viewsOn("left"), right: viewsOn("right") };
}
