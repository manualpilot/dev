import { isUtf8 } from "node:buffer";
import type { Cell } from "./types.ts";

/** How many rows a statement can return. */
export const MAX_ROWS = 1000;

/** In characters. A longer text is cut off. */
export const MAX_TEXT = 10_000;

/** In characters. A statement returns no more rows after this many. */
export const MAX_SIZE = 10_000_000;

/** In bytes. Of longer binary data, only this much shows. */
export const MAX_BINARY = 32;

/** What a query says that leaves a transaction open. */
export const ROLLED_BACK = "The transaction was rolled back, as nothing commits it";

/** Whether this can be a text, which has no control characters other than tabs and line breaks. */
export function isText(value: Buffer) {
  const hasControl = value.subarray(0, 1000).some((byte) => byte < 32 && ![9, 10, 13].includes(byte));
  return !hasControl && isUtf8(value);
}

export function readBinary(value: Buffer): Cell {
  return { binary: value.toString("hex", 0, MAX_BINARY), size: value.length };
}

export function cutText(text: string, maxLength = MAX_TEXT) {
  return text.length > maxLength ? `${text.slice(0, maxLength)}…` : text;
}

/** Reads a number as a database writes it. */
export function readNumber(text: string): Cell {
  const number = Number(text);
  // Such as for 1.50, or for one that is too large for JavaScript.
  return Number.isFinite(number) && String(number) === text ? number : { number: text };
}
