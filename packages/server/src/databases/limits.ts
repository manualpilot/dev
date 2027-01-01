import type { Cell } from "./types.ts";

/** How many rows a statement can return. */
export const MAX_ROWS = 1000;

/** In characters. A longer text is cut off. */
const MAX_TEXT = 10_000;

/** In characters. A statement returns no more rows after this many. */
export const MAX_SIZE = 10_000_000;

/** In bytes. Of longer binary data, only this much shows. */
export const MAX_BINARY = 32;

/** What a query says that leaves a transaction open. */
export const ROLLED_BACK = "The transaction was rolled back, as nothing commits it";

export function cutText(text: string) {
  return text.length > MAX_TEXT ? `${text.slice(0, MAX_TEXT)}…` : text;
}

/** Reads a number as a database writes it. */
export function readNumber(text: string): Cell {
  const number = Number(text);
  // Such as for 1.50, or for one that is too large for JavaScript.
  return Number.isFinite(number) && String(number) === text ? number : { number: text };
}
