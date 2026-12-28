import type { RefObject } from "react";
import { flushSync } from "react-dom";
import { focusView } from "./focus.ts";
import { useTabAreas } from "./useTabAreas.ts";
import { useViewDrag } from "./useViewDrag.ts";
import { showItem } from "./view-items.ts";

/** Lets the mouse drag the tabs or icons of a list as in `useViewDrag`, and moves them to where they are dropped. */
export function useViewDrop(handle: string, listRef: RefObject<HTMLElement | null>) {
  const tabs = useTabAreas();
  return useViewDrag(handle, listRef, ({ id, area, index, list }) => {
    flushSync(() => tabs.move(id, area, index));
    // The item was in view during the drag, but the place it went to may not be.
    showItem(list, id);
    // It can be a new element, without the focus that the old one had.
    focusView(area, id);
  });
}
