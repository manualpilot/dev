/** Where a hovering tab is in the room that it has, in pixels. */
export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

type Size = Pick<Box, "width" | "height">;

/** What a tab has while it hovers. */
export interface Hovering extends Box {
  /** Stays the same when the tab gets another id, such as that of a buffer once it is a file. */
  key: string;
  /** The one with the highest is in front. */
  level: number;
  isMaximized: boolean;
  /** One that is also maximized is that again when it comes back. */
  isMinimized: boolean;
}

/** The edges and corners that a hovering tab can be resized by, as in the names of the cursors. */
export const EDGES = ["n", "e", "s", "w", "ne", "se", "sw", "nw"] as const;
export type Edge = (typeof EDGES)[number];

const DEFAULT_SIZE: Size = { width: 640, height: 400 };
const MIN_SIZE: Size = { width: 240, height: 120 };

/** Makes a box as large as the room at most, and puts all of it in there. */
export function fit({ x, y, width, height }: Box, room: Size): Box {
  const size = { width: Math.min(width, room.width), height: Math.min(height, room.height) };
  return {
    x: clamp(x, 0, room.width - size.width),
    y: clamp(y, 0, room.height - size.height),
    ...size,
  };
}

/** Moves an edge or a corner of a box, as far as the room and the smallest size allow. The other sides stay. */
export function resize(box: Box, edge: Edge, [byX, byY]: readonly [number, number], room: Size): Box {
  const [left, right] = moveSides(
    [box.x, box.x + box.width],
    [edge.includes("w") ? byX : 0, edge.includes("e") ? byX : 0],
    MIN_SIZE.width,
    room.width,
  );
  const [top, bottom] = moveSides(
    [box.y, box.y + box.height],
    [edge.includes("n") ? byY : 0, edge.includes("s") ? byY : 0],
    MIN_SIZE.height,
    room.height,
  );
  return { x: left, y: top, width: right - left, height: bottom - top };
}

function moveSides(
  [start, end]: readonly [number, number],
  [byStart, byEnd]: readonly [number, number],
  min: number,
  max: number,
): [number, number] {
  // In a small window it can be smaller than that already.
  const smallest = Math.min(min, end - start);
  return [clamp(start + byStart, 0, end - smallest), clamp(end + byEnd, start + smallest, max)];
}

function clamp(value: number, min: number, max: number) {
  return Math.max(min, Math.min(value, max));
}

/** The style that puts a box in its place. The room can be smaller than in the window where it got that. */
export function toStyle({ x, y, width, height }: Box) {
  return {
    left: `max(0px, min(${x}px, 100% - ${width}px))`,
    top: `max(0px, min(${y}px, 100% - ${height}px))`,
    width: `min(${width}px, 100%)`,
    height: `min(${height}px, 100%)`,
  };
}

/** Finds the box for a tab that starts to hover, or goes on with the size that it has, at a point on the page. */
export function placeAt(point: { x: number; y: number }, size = DEFAULT_SIZE): Box {
  const room = document.querySelector(".hovering-tabs")?.getBoundingClientRect() ?? new DOMRect();
  const { width, height } = size;
  return fit({ x: point.x - room.left, y: point.y - room.top, width, height }, room);
}

/** Whether a hovering tab that shows has another one on top of it, at least in part. */
export function isCovered(id: string) {
  const windows = [...document.querySelectorAll<HTMLElement>(".hovering-tab")];
  const own = windows.find((element) => element.dataset.hovering === id);
  if (!own) return false;
  const bounds = own.getBoundingClientRect();
  return windows.some((element) => {
    if (Number(element.style.zIndex) <= Number(own.style.zIndex)) return false;
    const { left, right, top, bottom } = element.getBoundingClientRect();
    return left < bounds.right && right > bounds.left && top < bounds.bottom && bottom > bounds.top;
  });
}
