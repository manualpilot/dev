import { type Area, findAreas, isTab } from "./views.tsx";

/** How far beside its own list, in pixels, the pointer can stray before the item leaves it. */
const TOLERANCE = 24;
/** How close to an end of a list, in pixels, the pointer makes it scroll. It also does past the end. */
const SCROLL_EDGE = 24;
/** How fast that goes, in pixels per millisecond. */
const SCROLL_SPEED = 0.5;

/** The names that each axis has for the sides of a box, and for moving things along it. */
export const AXES = {
  x: { start: "left", end: "right", size: "width", scroll: "scrollLeft", translate: "translateX" },
  y: { start: "top", end: "bottom", size: "height", scroll: "scrollTop", translate: "translateY" },
} as const;

export type Axis = keyof typeof AXES;

/**
 * The room that is made for what is not from a list along the same axis, in pixels: for an icon among tabs, which is
 * about as wide as a tab with a short name, and for a tab among icons, which is exactly the size of an icon.
 */
const OTHER_SIZES: Record<Axis, number> = { x: 100, y: 32 };

export interface Point {
  x: number;
  y: number;
}

/** A place in a list. */
export interface Landing {
  area: Area;
  /** Counted without what goes there. */
  index: number;
  list: HTMLElement;
}

interface List {
  area: Area;
  /** All that there is of the area. A side has two parts, the panel while it is open and the bar. */
  parts: HTMLElement[];
  /** What the pointer has to be over for a tab to go there. */
  bar: HTMLElement;
  element: HTMLElement;
  /** The one that the list runs along. */
  axis: Axis;
  /** The items other than the dragged one, with their sides in the list's content. */
  items: { element: HTMLElement; start: number; end: number }[];
}

interface LandingOptions {
  /** The id of the view that is dragged. */
  id: string;
  /** What follows the pointer. */
  dragged: HTMLElement;
  /** Where on it the pointer took hold of it. Without this, that is in the middle of the gap. */
  hold?: Point;
  /** The list that it was lifted out of, with the place that it had there, and its size along that. */
  own?: { list: HTMLElement; index: number; size: number };
}

/**
 * Finds out where a view would go that is dragged, which is a list that opens a gap for it. A tab goes to the one that
 * the pointer is over, if there is one and no hovering tab is on top of it there. Anything else goes to the nearest one.
 *
 * The list with the gap has `data-drop`, the size of that in `--dragged-size`, and how far it is from the end of the list
 * in `--drop-shift`. Every list has `data-dragging`.
 */
export function startLanding({ id, dragged, hold, own }: LandingOptions) {
  const openGap = (element: HTMLElement, size: number) => {
    element.dataset.drop = "";
    element.style.setProperty("--dragged-size", `${size}px`);
  };
  // The list gets as much room at its end as the item took, so that it does not scroll.
  if (own) openGap(own.list, own.size);

  const ownAxis = own && toAxis(own.list);
  const toSize = (axis: Axis) => (own && axis === ownAxis ? own.size : OTHER_SIZES[axis]);
  const lists = findLists(id, dragged);
  const ownList = lists.find(({ element }) => element === own?.list);
  const covers = [...document.querySelectorAll(".hovering-tab")]
    .filter((element) => element !== dragged)
    .map((element) => element.getBoundingClientRect());
  let list = ownList;
  let index = own?.index ?? 0;
  let pointer: Point = { x: 0, y: 0 };

  /** How far the pointer is from an element along one axis. */
  const distanceAlong = (axis: Axis, element: HTMLElement) => {
    const bounds = element.getBoundingClientRect();
    return Math.max(0, bounds[AXES[axis].start] - pointer[axis], pointer[axis] - bounds[AXES[axis].end]);
  };
  const distanceToAny = (elements: HTMLElement[]) =>
    Math.min(
      ...elements.map((element) => Math.hypot(distanceAlong("x", element), distanceAlong("y", element))),
    );

  const ownPart = own?.list.closest<HTMLElement>("[data-view-area]") ?? own?.list;
  const listAtPointer = () => {
    if (own && ownAxis && ownPart) {
      // It can go past the ends of the list, but not of the area, as there can be another one next to that.
      const isBeside = distanceAlong(ownAxis === "x" ? "y" : "x", own.list) <= TOLERANCE;
      if (isBeside && distanceAlong(ownAxis, ownPart) === 0) return ownList;
    }
    if (!isTab(id)) return lists.toSorted((a, b) => distanceToAny(a.parts) - distanceToAny(b.parts))[0];
    const { x, y } = pointer;
    if (covers.some(({ left, right, top, bottom }) => x >= left && x < right && y >= top && y < bottom))
      return;
    return lists.find(({ bar }) => distanceToAny([bar]) === 0);
  };

  const closeGap = ({ element, items }: List) => {
    delete element.dataset.drop;
    for (const item of items) item.element.style.transform = "";
  };

  const update = () => {
    const next = listAtPointer();
    if (next !== list) {
      if (list) closeGap(list);
      if (next) openGap(next.element, toSize(next.axis));
      list = next;
    }
    if (!next) return;

    // The gap stays in the part of the list that is in view, even if the item is past an end of it.
    const { axis, element, items } = next;
    const { start, end, scroll, translate } = AXES[axis];
    const size = toSize(axis);
    const bounds = element.getBoundingClientRect();
    const itemStart = pointer[axis] - (hold?.[axis] ?? size / 2);
    const position = Math.max(bounds[start], Math.min(bounds[end] - size, itemStart));
    const offset = position - bounds[start] + element[scroll];
    index = items.filter((item) => (item.start + item.end) / 2 < offset).length;
    items.forEach(({ element }, i) => {
      element.style.transform = i < index ? "" : `${translate}(${size}px)`;
    });
    const listEnd = items.at(-1)?.end ?? 0;
    element.style.setProperty("--drop-shift", `${(items[index]?.start ?? listEnd) - listEnd}px`);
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

  let isSliding = false;
  return {
    /** Returns whether there is a list that it would go to. */
    moveTo(x: number, y: number) {
      pointer = { x, y };
      update();
      if (!isSliding) {
        // From here on items slide. Reading the layout first keeps the ones that are moved already from it.
        document.body.getBoundingClientRect();
        for (const { element } of lists) element.dataset.dragging = "";
        isSliding = true;
      }
      return list !== undefined;
    },
    /** Puts the lists back as they were, and returns the place that it would go to, if there is one. */
    stop(): Landing | undefined {
      cancelAnimationFrame(frame);
      for (const each of lists) {
        closeGap(each);
        delete each.element.dataset.dragging;
        each.element.style.removeProperty("--dragged-size");
        each.element.style.removeProperty("--drop-shift");
      }
      return list && { area: list.area, index, list: list.element };
    },
  };
}

/**
 * Finds out where on the screen the corner is of what was dropped outside of the browser, or nothing if it was inside.
 * `hold` is where the pointer had hold of it. What the browser has around the page is not outside, as the pointer gets
 * there easily when something goes to an edge.
 */
export function findOutside({ screenX, screenY }: PointerEvent, hold: Point): Point | undefined {
  const { screenX: left, screenY: top, outerWidth, outerHeight } = window;
  const isInside =
    screenX >= left && screenX < left + outerWidth && screenY >= top && screenY < top + outerHeight;
  return isInside ? undefined : { x: screenX - hold.x, y: screenY - hold.y };
}

/** The lists of every area that a view can go to, apart from a bottom panel that is closed. */
function findLists(id: string, dragged: HTMLElement): List[] {
  return findAreas(id).flatMap((area) => {
    const parts = [...document.querySelectorAll<HTMLElement>(`[data-view-area="${area}"]`)].filter((part) =>
      part.checkVisibility({ visibilityProperty: true }),
    );
    const element = parts.flatMap((part) => part.querySelector<HTMLElement>("[data-view-list]") ?? [])[0];
    if (!element) return [];
    const bar = element.closest<HTMLElement>("[data-view-bar]") ?? element;
    const axis = toAxis(element);
    const { start, end, scroll } = AXES[axis];
    const origin = element.getBoundingClientRect()[start] - element[scroll];
    const items = [...element.querySelectorAll<HTMLElement>("[data-view]")]
      .filter((item) => item !== dragged)
      .map((item) => {
        const bounds = item.getBoundingClientRect();
        return { element: item, start: bounds[start] - origin, end: bounds[end] - origin };
      });
    return [{ area, parts, bar, element, axis, items }];
  });
}

export function toAxis(list: HTMLElement): Axis {
  return list.dataset.viewList === "y" ? "y" : "x";
}
