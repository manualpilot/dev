import { useDrag } from "@mantine/hooks";
import { type RefObject, useEffect, useRef } from "react";
import { type Box, type Edge, fit, type Hovering, resize, toStyle } from "./hovering.ts";
import { THRESHOLD } from "./useViewDrag.ts";
import { findOutside, type Landing, type Point, startLanding } from "./view-landing.ts";

interface HoveringDragOptions {
  /** That of the tab. */
  id: string;
  hovering: Hovering;
  onChange: (box: Box) => void;
  /** Called when it is dropped on a list. */
  onLand: (landing: Landing) => void;
  /** Called when it is dropped outside of the browser, with where it is on the screen. Returns whether it goes there. */
  onPopOut: (at: Point) => boolean;
}

/**
 * Lets the pointer move a hovering tab, whose element has the first ref, and resize it. Returns the refs for what it moves
 * by, and for what has the edges, each with its name in `data-edge`. Until the end, this only changes the element on the
 * screen, so that not every move goes to the server. While it is over a list that it would go to, it has `data-landing`.
 */
export function useHoveringDrag(ref: RefObject<HTMLElement | null>, options: HoveringDragOptions) {
  const { id, hovering, onChange, onLand, onPopOut } = options;
  const dragRef = useRef<ReturnType<typeof startMoving>>(null);
  const resizeDragRef = useRef<ReturnType<typeof startResizing>>(null);

  useEffect(
    () => () => {
      dragRef.current?.stop();
    },
    [],
  );

  const { ref: moveRef } = useDrag(
    ({ last, canceled, initial, xy, movement, event }) => {
      if (!ref.current) return;
      dragRef.current ??= startMoving(id, ref.current, initial);
      const { hold } = dragRef.current;
      const box = dragRef.current.moveTo(xy, movement);
      if (!last) return;
      const landing = dragRef.current.stop();
      dragRef.current = null;
      if (landing && !canceled) return onLand(landing);
      const outside = canceled ? undefined : findOutside(event, hold);
      // It hovers where it was before once that window closes.
      if (canceled || (outside && onPopOut(outside))) Object.assign(ref.current.style, toStyle(hovering));
      else onChange(box);
    },
    { threshold: THRESHOLD, enabled: !hovering.isMaximized },
  );

  const { ref: resizeRef } = useDrag(({ first, last, canceled, movement, event }) => {
    if (!ref.current) return;
    if (first) {
      const handle = event.target as HTMLElement;
      // Keeps the cursor the same when the pointer gets ahead of the edge.
      handle.setPointerCapture(event.pointerId);
      resizeDragRef.current = startResizing(ref.current, handle.dataset.edge as Edge);
    }
    const box = resizeDragRef.current?.(movement);
    if (!last || !box) return;
    resizeDragRef.current = null;
    if (canceled) Object.assign(ref.current.style, toStyle(hovering));
    else onChange(box);
  });

  return { moveRef, resizeRef };
}

type Movement = readonly [number, number];

function startMoving(id: string, element: HTMLElement, [startX, startY]: Movement) {
  const { box, room } = measure(element);
  const { left, top } = element.getBoundingClientRect();
  const target = startLanding({ id, dragged: element });
  return {
    /** Where on it the pointer took hold of it. */
    hold: { x: startX - left, y: startY - top },
    moveTo([x, y]: Movement, [byX, byY]: Movement) {
      const moved = fit({ ...box, x: box.x + byX, y: box.y + byY }, room);
      Object.assign(element.style, toStyle(moved));
      if (target.moveTo(x, y)) element.dataset.landing = "";
      else delete element.dataset.landing;
      return moved;
    },
    /** Returns the place in a list that it goes to, if there is one. */
    stop() {
      delete element.dataset.landing;
      return target.stop();
    },
  };
}

function startResizing(element: HTMLElement, edge: Edge) {
  const { box, room } = measure(element);
  return (movement: Movement) => {
    const resized = resize(box, edge, movement, room);
    Object.assign(element.style, toStyle(resized));
    return resized;
  };
}

/** Finds out where the element of a hovering tab is, which can be elsewhere than in a larger window. */
function measure(element: HTMLElement) {
  const { offsetLeft: x, offsetTop: y, offsetWidth: width, offsetHeight: height, offsetParent } = element;
  const room = { width: offsetParent?.clientWidth ?? 0, height: offsetParent?.clientHeight ?? 0 };
  return { box: { x, y, width, height }, room };
}
