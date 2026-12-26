import { diffIndices } from "node-diff3";

/** Takes some characters out of a text, and puts others in their place. */
export interface TextEdit {
  index: number;
  remove: number;
  insert: string;
}

/**
 * Finds what to change in a text to get another one. What both have is left alone, as someone else can be working
 * there. The places are those before any of the changes.
 */
export function findEdits(from: string, to: string): TextEdit[] {
  const lines = toLines(from);
  let index = 0;
  let next = 0;
  return diffIndices(lines, toLines(to)).flatMap(
    ({ buffer1, buffer1Content: before, buffer2Content: after }) => {
      for (; next < buffer1[0]; next++) index += lines[next]?.length ?? 0;
      // As many lines as before are most often the same ones, with changes in each.
      const pairs =
        before.length === after.length
          ? before.map((line, place) => [line, after[place] ?? ""] as const)
          : [[before.join(""), after.join("")] as const];
      next += before.length;
      return pairs.map(([old, now]) => {
        const edit = findEdit(index, old, now);
        index += old.length;
        return edit;
      });
    },
  );
}

/** Leaves alone what is the same at the start and at the end. */
function findEdit(index: number, from: string, to: string): TextEdit {
  const shortest = Math.min(from.length, to.length);
  let head = 0;
  while (head < shortest && from[head] === to[head]) head++;
  // Yjs cannot change half of a character that takes two places, such as an emoji.
  if (/[\uD800-\uDBFF]/.test(from[head - 1] ?? "")) head--;
  let tail = 0;
  while (tail < shortest - head && from.at(-1 - tail) === to.at(-1 - tail)) tail++;
  if (tail > 0 && /[\uDC00-\uDFFF]/.test(from.at(-tail) ?? "")) tail--;
  return { index: index + head, remove: from.length - tail - head, insert: to.slice(head, to.length - tail) };
}

/** With the line break at the end of each. */
function toLines(text: string) {
  return text.split(/(?<=\n)/);
}
