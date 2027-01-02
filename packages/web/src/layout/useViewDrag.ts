import { useDrag } from "@mantine/hooks";
import { type RefObject, useEffect, useRef } from "react";
import { AXES, findOutside, type Landing, type Point, startLanding, toAxis } from "./view-landing.ts";

/** How far the pointer moves, in pixels, before a press is a drag rather than a click. */
export const THRESHOLD = 5;

/** Where an item was dropped. */
export interface ViewDrop {
  /** The id of the item's view. */
  id: string;
  /** Where its top left corner was on the page. */
  point: Point;
  /** The place in a list that it goes to. Only a tab can be dropped where there is none. */
  landing: Landing | undefined;
  /** Where its corner was on the screen, if that is outside of the browser. */
  outside: Point | undefined;
}

/**
 * Lets the mouse drag the items of a list, which are tabs or icons, to another place in it, to another area, or to where
 * there is no list. The element of an item has the id of its view in `data-view`. That of a list has its axis in
 * `data-view-list`. It is in an element with `data-view-bar`, which is what takes the items that are dropped on it, and in
 * one that has the name of the area in `data-view-area`. `handle` finds the part of an item that it can be dragged by.
 * Returns a ref for the list, on top of the one it takes, and whether the mouse is pressed on it.
 *
 * Until the drop, this only moves the elements on the screen, so that not every move renders the views.
 */
export function useViewDrag(
  handle: string,
  listRef: RefObject<HTMLElement | null>,
  onDrop: (drop: ViewDrop) => void,
) {
  const pressRef = useRef<{ item: HTMLElement; hold: Point }>(null);
  const dragRef = useRef<ReturnType<typeof startDrag>>(null);

  useEffect(
    () => () => {
      dragRef.current?.stop();
    },
    [],
  );

  const { ref, active } = useDrag(({ first, last, canceled, xy: [x, y], distance, event }) => {
    const list = listRef.current;
    if (!list) return;

    if (first) {
      // Not by touch, which is for scrolling.
      const held = event.pointerType === "touch" ? null : (event.target as Element).closest(handle);
      const item = held?.closest<HTMLElement>("[data-view]");
      const { left = 0, top = 0 } = item?.getBoundingClientRect() ?? {};
      pressRef.current = item ? { item, hold: { x: x - left, y: y - top } } : null;
    }

    const press = pressRef.current;
    if (press && !dragRef.current && Math.max(...distance) >= THRESHOLD) {
      dragRef.current = startDrag(list, press.item, press.hold);
    }
    dragRef.current?.moveTo(x, y);

    if (last && dragRef.current) {
      const drop = dragRef.current.stop(event);
      dragRef.current = null;
      if (canceled) return;
      if (drop) onDrop(drop);
      // The item is always under the pointer, so a click comes next. It only counts as one on the list, for
      // an item that is where it was.
      const { left, right, top, bottom } = list.getBoundingClientRect();
      if (drop || x < left || x >= right || y < top || y >= bottom) skipClick();
    }
  });
  return { ref, pressed: active };
}

/**
 * Lifts an item out of its list and keeps it under the pointer, while the list that it would go to opens a gap. `hold` is
 * where on the item the pointer took hold of it. Meanwhile the item has `data-dragged`.
 */
function startDrag(ownList: HTMLElement, dragged: HTMLElement, hold: Point) {
  const { width, height } = dragged.getBoundingClientRect();
  const id = dragged.dataset.view ?? "";
  const own = {
    list: ownList,
    index: [...ownList.children].indexOf(dragged),
    size: { width, height }[AXES[toAxis(ownList)].size],
  };
  dragged.dataset.dragged = "";
  dragged.style.width = `${width}px`;
  dragged.style.height = `${height}px`;
  const target = startLanding({ id, dragged, hold, own });
  let point: Point = { x: 0, y: 0 };

  return {
    moveTo(x: number, y: number) {
      point = { x: x - hold.x, y: y - hold.y };
      dragged.style.left = `${point.x}px`;
      dragged.style.top = `${point.y}px`;
      target.moveTo(x, y);
    },
    /** Puts everything back in its place, and returns where the item should go if that is another one. */
    stop(event?: PointerEvent): ViewDrop | null {
      const landing = target.stop();
      delete dragged.dataset.dragged;
      for (const property of ["width", "height", "left", "top"]) dragged.style.removeProperty(property);
      if (landing?.list === ownList && landing.index === own.index) return null;
      return { id, point, landing, outside: event && !landing ? findOutside(event, hold) : undefined };
    },
  };
}

/** Keeps the click that comes with the end of a drag from counting as one on the item. */
function skipClick() {
  const skip = (event: MouseEvent) => event.stopPropagation();
  window.addEventListener("click", skip, { capture: true });
  setTimeout(() => window.removeEventListener("click", skip, { capture: true }));
}
