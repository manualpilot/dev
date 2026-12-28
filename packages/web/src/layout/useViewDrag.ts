import { useDrag } from "@mantine/hooks";
import { type RefObject, useEffect, useRef } from "react";
import { type Area, findAreas } from "./views.tsx";

/** How far the pointer moves, in pixels, before a press is a drag rather than a click. */
const THRESHOLD = 5;
/** How far beside its own list, in pixels, the pointer can stray before the item goes to another. */
const TOLERANCE = 24;
/** How close to an end of a list, in pixels, the pointer makes it scroll. It also does past the end. */
const SCROLL_EDGE = 24;
/** How fast that goes, in pixels per millisecond. */
const SCROLL_SPEED = 0.5;

/** The names that each axis has for the sides of a box, and for moving things along it. */
const AXES = {
  x: { start: "left", end: "right", size: "width", scroll: "scrollLeft", translate: "translateX" },
  y: { start: "top", end: "bottom", size: "height", scroll: "scrollTop", translate: "translateY" },
} as const;

type Axis = keyof typeof AXES;

/**
 * The room that is made for an item from a list along the other axis, in pixels: for an icon among tabs, which is about
 * as wide as a tab with a short name, and for a tab among icons, which is exactly the size of an icon.
 */
const OTHER_SIZES: Record<Axis, number> = { x: 100, y: 32 };

/** Where an item was dropped. */
export interface ViewDrop {
  /** The id of the item's view. */
  id: string;
  area: Area;
  /** The place in that area's list, counted without the item itself. */
  index: number;
  list: HTMLElement;
}

interface Point {
  x: number;
  y: number;
}

interface List {
  area: Area;
  /** What the pointer can be over for the item to go there. A side has two, the panel while it is open and the bar. */
  parts: HTMLElement[];
  element: HTMLElement;
  /** The one that the list runs along. */
  axis: Axis;
  /** The items other than the dragged one, with their sides in the list's content. */
  items: { element: HTMLElement; start: number; end: number }[];
}

/**
 * Lets the mouse drag the items of a list, which are tabs or icons, to another place in it, or to another area. The
 * element of an item has the id of its view in `data-view`. That of a list has its axis in `data-view-list`, and is in
 * an element that has the name of the area in `data-view-area`. `handle` finds the part of an item that it can be
 * dragged by. Returns a ref for the list, on top of the one it takes, and whether the mouse is pressed on it.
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
      const drop = dragRef.current.stop();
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
 * Lifts an item out of its list and keeps it under the pointer. The list of the area that is nearest to the
 * pointer opens a gap where the item would go. `hold` is where on the item the pointer took hold of it.
 *
 * Meanwhile the item has `data-dragged`, the list with the gap has `data-drop`, and every list has
 * `data-dragging`. The one with the gap also has the size of that in `--dragged-size`, and how far it is from the end
 * of the list in `--drop-shift`.
 */
function startDrag(ownList: HTMLElement, dragged: HTMLElement, hold: Point) {
  const ownAxis = toAxis(ownList);
  const { width, height, [AXES[ownAxis].size]: ownSize } = dragged.getBoundingClientRect();
  const toSize = (axis: Axis) => (axis === ownAxis ? ownSize : OTHER_SIZES[axis]);
  const ownIndex = [...ownList.children].indexOf(dragged);

  // The list gets as much room at its end as the item took, so that it does not scroll.
  dragged.dataset.dragged = "";
  dragged.style.width = `${width}px`;
  dragged.style.height = `${height}px`;
  ownList.dataset.drop = "";
  ownList.style.setProperty("--dragged-size", `${ownSize}px`);

  const lists = findLists(dragged);
  const own = lists.find(({ element }) => element === ownList);
  let list = own;
  let index = ownIndex;
  let pointer: Point = { x: 0, y: 0 };

  /** How far the pointer is from an element along one axis. */
  const distanceAlong = (axis: Axis, element: HTMLElement) => {
    const bounds = element.getBoundingClientRect();
    return Math.max(0, bounds[AXES[axis].start] - pointer[axis], pointer[axis] - bounds[AXES[axis].end]);
  };
  const distanceTo = ({ parts }: List) =>
    Math.min(...parts.map((part) => Math.hypot(distanceAlong("x", part), distanceAlong("y", part))));

  const ownPart = ownList.closest<HTMLElement>("[data-view-area]") ?? ownList;
  const listAtPointer = () => {
    // It can go past the ends of the list, but not of the area, as there can be another one next to that.
    const isBeside = distanceAlong(ownAxis === "x" ? "y" : "x", ownList) <= TOLERANCE;
    if (isBeside && distanceAlong(ownAxis, ownPart) === 0) return own;
    return lists.toSorted((a, b) => distanceTo(a) - distanceTo(b))[0];
  };

  const update = () => {
    const next = listAtPointer();
    if (!next) return;
    const { start, end, scroll, translate } = AXES[next.axis];
    const size = toSize(next.axis);
    if (next !== list) {
      if (list) {
        delete list.element.dataset.drop;
        for (const { element } of list.items) element.style.transform = "";
      }
      next.element.dataset.drop = "";
      next.element.style.setProperty("--dragged-size", `${size}px`);
      list = next;
    }

    dragged.style.left = `${pointer.x - hold.x}px`;
    dragged.style.top = `${pointer.y - hold.y}px`;

    // The gap stays in the part of the list that is in view, even if the item is past an end of it.
    const bounds = next.element.getBoundingClientRect();
    const position = Math.max(
      bounds[start],
      Math.min(bounds[end] - size, pointer[next.axis] - hold[next.axis]),
    );
    const offset = position - bounds[start] + next.element[scroll];
    index = next.items.filter((item) => (item.start + item.end) / 2 < offset).length;
    next.items.forEach(({ element }, i) => {
      element.style.transform = i < index ? "" : `${translate}(${size}px)`;
    });
    const listEnd = next.items.at(-1)?.end ?? 0;
    next.element.style.setProperty("--drop-shift", `${(next.items[index]?.start ?? listEnd) - listEnd}px`);
  };

  // On every frame, as the list goes on scrolling while the pointer is held still.
  let previous = performance.now();
  let frame = requestAnimationFrame(function scrollList(now) {
    if (list) {
      const { start, end, scroll } = AXES[list.axis];
      const bounds = list.element.getBoundingClientRect();
      const position = pointer[list.axis];
      const direction =
        position < bounds[start] + SCROLL_EDGE ? -1 : position > bounds[end] - SCROLL_EDGE ? 1 : 0;
      if (direction) {
        list.element[scroll] += direction * SCROLL_SPEED * Math.max(0, now - previous);
        update();
      }
    }
    previous = now;
    frame = requestAnimationFrame(scrollList);
  });

  return {
    moveTo(x: number, y: number) {
      pointer = { x, y };
      update();
      if (ownList.dataset.dragging !== undefined) return;
      // From here on items slide. Reading the layout first keeps the ones that are moved already from it.
      ownList.getBoundingClientRect();
      for (const { element } of lists) element.dataset.dragging = "";
    },
    /** Puts everything back in its place, and returns where the item should go if that is another one. */
    stop(): ViewDrop | null {
      cancelAnimationFrame(frame);
      for (const { element, items } of lists) {
        delete element.dataset.dragging;
        delete element.dataset.drop;
        element.style.removeProperty("--dragged-size");
        element.style.removeProperty("--drop-shift");
        for (const item of items) item.element.style.transform = "";
      }
      delete dragged.dataset.dragged;
      for (const property of ["width", "height", "left", "top"]) dragged.style.removeProperty(property);

      if (!list || (list === own && index === ownIndex)) return null;
      return { id: dragged.dataset.view ?? "", area: list.area, index, list: list.element };
    },
  };
}

/** The lists of every area that an item can go to, apart from a bottom panel that is closed. */
function findLists(dragged: HTMLElement): List[] {
  return findAreas(dragged.dataset.view ?? "").flatMap((area) => {
    const parts = [...document.querySelectorAll<HTMLElement>(`[data-view-area="${area}"]`)].filter((part) =>
      part.checkVisibility({ visibilityProperty: true }),
    );
    const element = parts.flatMap((part) => part.querySelector<HTMLElement>("[data-view-list]") ?? [])[0];
    if (!element) return [];
    const axis = toAxis(element);
    const { start, end, scroll } = AXES[axis];
    const origin = element.getBoundingClientRect()[start] - element[scroll];
    const items = [...element.querySelectorAll<HTMLElement>("[data-view]")]
      .filter((item) => item !== dragged)
      .map((item) => {
        const bounds = item.getBoundingClientRect();
        return { element: item, start: bounds[start] - origin, end: bounds[end] - origin };
      });
    return [{ area, parts, element, axis, items }];
  });
}

function toAxis(list: HTMLElement): Axis {
  return list.dataset.viewList === "y" ? "y" : "x";
}

/** Keeps the click that comes with the end of a drag from counting as one on the item. */
function skipClick() {
  const skip = (event: MouseEvent) => event.stopPropagation();
  window.addEventListener("click", skip, { capture: true });
  setTimeout(() => window.removeEventListener("click", skip, { capture: true }));
}
