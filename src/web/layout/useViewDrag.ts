import { useDrag } from "@mantine/hooks";
import { type RefObject, useEffect, useRef } from "react";
import type { Side, TabArea } from "./views.tsx";

/** How far the pointer moves, in pixels, before a press is a drag rather than a click. */
const THRESHOLD = 5;
/** How far beside its own list, in pixels, the pointer can stray before the item goes to another. */
const TOLERANCE = 24;
/** How fast a list scrolls while the pointer is past one of its ends, in pixels per millisecond. */
const SCROLL_SPEED = 0.5;

/** The names that each axis has for the sides of a box, and for moving things along it. */
const AXES = {
  x: { start: "left", end: "right", size: "width", scroll: "scrollLeft", translate: "translateX" },
  y: { start: "top", end: "bottom", size: "height", scroll: "scrollTop", translate: "translateY" },
} as const;

/**
 * Something that stands for a view and can be dragged. Its element has the view's id in `data-view`, and is
 * in the list of an area, whose element has the area's name in `data-view-area`.
 */
interface DragKind<Area extends string> {
  /** The areas it can go to. */
  areas: readonly Area[];
  /** The axis that its lists run along. */
  axis: keyof typeof AXES;
  /** Finds the list in an area. */
  list: string;
  /** Finds the part of an item that it can be dragged by. */
  handle: string;
}

export const TAB_DRAG: DragKind<TabArea> = {
  areas: ["main", "bottom"],
  axis: "x",
  list: '[role="tablist"]',
  // Not the close button.
  handle: '[role="tab"]',
};

export const ICON_DRAG: DragKind<Side> = {
  areas: ["left", "right"],
  axis: "y",
  list: '[role="toolbar"]',
  handle: "button",
};

/** Where an item was dropped. */
export interface ViewDrop<Area extends string> {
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

interface List<Area extends string> {
  area: Area;
  areaElement: HTMLElement;
  element: HTMLElement;
  /** The items other than the dragged one, with their sides in the list's content. */
  items: { element: HTMLElement; start: number; end: number }[];
}

/**
 * Lets the mouse drag the items of a list to another place in it, or to another area. Returns a ref for the
 * list, on top of the one it takes, and whether the mouse is pressed on it.
 *
 * Until the drop, this only moves the elements on the screen, so that not every move renders the views.
 */
export function useViewDrag<Area extends string>(
  kind: DragKind<Area>,
  listRef: RefObject<HTMLElement | null>,
  onDrop: (drop: ViewDrop<Area>) => void,
) {
  const pressRef = useRef<{ item: HTMLElement; hold: Point }>(null);
  const dragRef = useRef<ReturnType<typeof startDrag<Area>>>(null);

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
      const handle = event.pointerType === "touch" ? null : (event.target as Element).closest(kind.handle);
      const item = handle?.closest<HTMLElement>("[data-view]");
      const { left = 0, top = 0 } = item?.getBoundingClientRect() ?? {};
      pressRef.current = item ? { item, hold: { x: x - left, y: y - top } } : null;
    }

    const press = pressRef.current;
    if (press && !dragRef.current && Math.max(...distance) >= THRESHOLD) {
      dragRef.current = startDrag(kind, list, press.item, press.hold);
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
 * `data-dragging`. The one with the gap also has the item's size along the list in `--dragged-size`, and how
 * far the gap is from the end of the list in `--drop-shift`.
 */
function startDrag<Area extends string>(
  kind: DragKind<Area>,
  ownList: HTMLElement,
  dragged: HTMLElement,
  hold: Point,
) {
  const { axis } = kind;
  const crossAxis = axis === "x" ? "y" : "x";
  const { start, end, scroll, translate } = AXES[axis];
  const { width, height, [AXES[axis].size]: size } = dragged.getBoundingClientRect();
  const ownIndex = [...ownList.children].indexOf(dragged);

  // The list gets as much room at its end as the item took, so that it does not scroll.
  dragged.dataset.dragged = "";
  dragged.style.width = `${width}px`;
  dragged.style.height = `${height}px`;
  ownList.dataset.drop = "";
  ownList.style.setProperty("--dragged-size", `${size}px`);

  const lists = findLists(kind, dragged);
  const own = lists.find(({ element }) => element === ownList);
  let list = own;
  let index = ownIndex;
  let pointer: Point = { x: 0, y: 0 };

  /** How far the pointer is beside an element, wherever it is along the lists. */
  const distanceTo = (element: HTMLElement) => {
    const bounds = element.getBoundingClientRect();
    const position = pointer[crossAxis];
    return Math.max(0, bounds[AXES[crossAxis].start] - position, position - bounds[AXES[crossAxis].end]);
  };

  const listAtPointer = () => {
    if (distanceTo(ownList) <= TOLERANCE) return own;
    return lists.toSorted((a, b) => distanceTo(a.areaElement) - distanceTo(b.areaElement))[0];
  };

  const update = () => {
    const next = listAtPointer();
    if (!next) return;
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
    const position = Math.max(bounds[start], Math.min(bounds[end] - size, pointer[axis] - hold[axis]));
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
      const bounds = list.element.getBoundingClientRect();
      const direction = pointer[axis] < bounds[start] ? -1 : pointer[axis] > bounds[end] ? 1 : 0;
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
    stop(): ViewDrop<Area> | null {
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

/** The lists of every area that an item can go to, apart from one that is closed. */
function findLists<Area extends string>(kind: DragKind<Area>, dragged: HTMLElement): List<Area>[] {
  const { start, end, scroll } = AXES[kind.axis];
  return kind.areas.flatMap((area) => {
    const areaElement = document.querySelector<HTMLElement>(`[data-view-area="${area}"]`);
    const element = areaElement?.querySelector<HTMLElement>(kind.list);
    if (!element || !areaElement?.checkVisibility({ visibilityProperty: true })) return [];
    const origin = element.getBoundingClientRect()[start] - element[scroll];
    const items = [...element.querySelectorAll<HTMLElement>("[data-view]")]
      .filter((item) => item !== dragged)
      .map((item) => {
        const bounds = item.getBoundingClientRect();
        return { element: item, start: bounds[start] - origin, end: bounds[end] - origin };
      });
    return [{ area, areaElement, element, items }];
  });
}

/** Keeps the click that comes with the end of a drag from counting as one on the item. */
function skipClick() {
  const skip = (event: MouseEvent) => event.stopPropagation();
  window.addEventListener("click", skip, { capture: true });
  setTimeout(() => window.removeEventListener("click", skip, { capture: true }));
}
