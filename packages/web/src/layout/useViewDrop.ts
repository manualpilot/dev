import type { RefObject } from "react";
import { flushSync } from "react-dom";
import { focusView } from "./focus.ts";
import { placeAt } from "./hovering.ts";
import { useTabAreas } from "./useTabAreas.ts";
import { useViewDrag } from "./useViewDrag.ts";
import { showItem } from "./view-items.ts";
import type { Landing } from "./view-landing.ts";

/**
 * Lets the mouse drag the tabs or icons of a list as in `useViewDrag`, and moves them to where they are dropped. A tab that
 * is not dropped on a list hovers from then on. Outside of the browser, it gets a window of its own.
 */
export function useViewDrop(handle: string, listRef: RefObject<HTMLElement | null>) {
  const tabs = useTabAreas();
  const land = useLanding();
  return useViewDrag(handle, listRef, ({ id, point, landing, outside }) => {
    const hovering = tabs.open.hovering.find((tab) => tab.id === id)?.hovering;
    if (landing && (landing.area !== "hovering" || hovering)) return land(id, landing);
    const box = placeAt(point, hovering);
    if (outside && flushSync(() => tabs.popOut(id, outside, box))) return;
    flushSync(() => tabs.hover(id, box, landing?.index));
    focusView("hovering", id);
  });
}

/** Returns a function that moves a tab or an icon to a place in a list. */
export function useLanding() {
  const tabs = useTabAreas();
  return (id: string, { area, index, list }: Landing) => {
    flushSync(() => tabs.move(id, area, index));
    // The item was in view during the drag, but the place it went to may not be.
    showItem(list, id);
    // It can be a new element, without the focus that the old one had.
    focusView(area, id);
  };
}
