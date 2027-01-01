import type { ContentChange, Position, Range } from "./protocol.ts";

/** Finds the places in a text that always has "\n" at the end of a line, for which it has to be read only once. */
export class LineIndex {
  readonly #text: string;
  /** Where each line starts. */
  readonly #starts: number[];

  constructor(text: string) {
    this.#text = text;
    this.#starts = [0];
    for (let index = text.indexOf("\n"); index !== -1; index = text.indexOf("\n", index + 1))
      this.#starts.push(index + 1);
  }

  toPosition(offset: number): Position {
    const place = Math.min(Math.max(offset, 0), this.#text.length);
    let [low, high] = [0, this.#starts.length - 1];
    while (low < high) {
      const middle = Math.ceil((low + high) / 2);
      if ((this.#starts[middle] ?? 0) <= place) low = middle;
      else high = middle - 1;
    }
    return { line: low, character: place - (this.#starts[low] ?? 0) };
  }

  /** A position after the end of a line is at its end, and one after the last line is at the end of the text. */
  toOffset({ line, character }: Position) {
    const start = this.#starts[line];
    if (start === undefined) return line < 0 ? 0 : this.#text.length;
    const next = this.#starts[line + 1];
    const end = next === undefined ? this.#text.length : next - 1;
    return Math.min(start + Math.max(character, 0), end);
  }

  toOffsets({ start, end }: Range) {
    const first = this.toOffset(start);
    return { start: first, end: Math.max(first, this.toOffset(end)) };
  }
}

/** Whether something that a server sent is a range. */
export function isRange(value: unknown): value is Range {
  const { start, end } = (value ?? {}) as Partial<Range>;
  return [start?.line, start?.character, end?.line, end?.character].every(Number.isInteger);
}

/**
 * Finds where a position is after a change. That is for the start of a part of the text or for its end, as what is added
 * right there is not in it. What was in a part that is gone is at the end of what came in its place.
 */
export function movePosition(position: Position, { range, text }: ContentChange, isEnd: boolean): Position {
  if (!range) return position;
  const { start, end } = range;
  const order = compare(position, start);
  if (order < 0 || (order === 0 && (isEnd || compare(start, end) < 0))) return position;
  const lines = text.split("\n");
  const last = lines.at(-1) ?? "";
  const added: Position = {
    line: start.line + lines.length - 1,
    character: (lines.length === 1 ? start.character : 0) + last.length,
  };
  if (compare(position, end) <= 0) return added;
  if (position.line > end.line) return { ...position, line: position.line - end.line + added.line };
  return { line: added.line, character: position.character - end.character + added.character };
}

function compare(a: Position, b: Position) {
  return a.line - b.line || a.character - b.character;
}
