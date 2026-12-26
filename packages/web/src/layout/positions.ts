/**
 * Something in a row that is in a shared document. Rows go from the lowest position to the highest. It can be any
 * number, so there is room between two, and moving one thing does not change the others.
 */
interface Positioned {
  id: string;
  position: number;
}

/**
 * Finds the position for something that goes in a place in a row, counted without the thing itself. If there is no
 * room for one, the others in the row get new positions too.
 */
export function findPositions(others: readonly Positioned[], id: string, index: number): Positioned[] {
  // Another browser can take things out of the row during a drag.
  const place = Math.min(index, others.length);
  const position = positionBetween(others[place - 1]?.position, others[place]?.position);
  if (position !== undefined) return [{ id, position }];
  const ids = others.map((other) => other.id).toSpliced(place, 0, id);
  return ids.map((id, position) => ({ id, position }));
}

/** Finds a position between two others, or past the only one. It is undefined if there is no room for one. */
function positionBetween(before: number | undefined, after: number | undefined) {
  if (before === undefined) return after === undefined ? 0 : after - 1;
  if (after === undefined) return before + 1;
  const middle = (before + after) / 2;
  return before < middle && middle < after ? middle : undefined;
}
