import type { FoundLine, Range, SearchResult } from "@manualpilot/mp-dev-server/search";

/** How much was found in a few words, such as "3 results". */
export function describeResult({ files, hasMore }: SearchResult) {
  const count = files.reduce((sum, { name, lines }) => sum + (name ? 1 : 0) + lines.length, 0);
  if (count === 0) return "No results";
  const results = `${count.toLocaleString("en")} ${count === 1 ? "result" : "results"}`;
  return hasMore ? `First ${results}` : results;
}

/** A part of a text, which is one that was found or what is between those. */
interface TextPart {
  /** Where it starts. */
  start: number;
  text: string;
  isMatch: boolean;
}

/** Takes a text apart at the matches in it, which are in order. */
export function splitText(text: string, matches: readonly Range[]): TextPart[] {
  const parts: TextPart[] = [];
  let position = 0;
  const add = (end: number, isMatch: boolean) => {
    if (end > position) parts.push({ start: position, text: text.slice(position, end), isMatch });
    position = Math.max(position, end);
  };
  for (const { start, end } of matches) {
    add(start, false);
    add(end, true);
  }
  add(text.length, false);
  return parts;
}

/** Where the first match of a line is for the editor, which counts from 1. */
export function toEditorRange({ number, offset, matches: [first] }: FoundLine) {
  const [start, end] = [first?.start ?? 0, first?.end ?? 0];
  return {
    startLineNumber: number,
    startColumn: offset + start + 1,
    endLineNumber: number,
    endColumn: offset + end + 1,
  };
}
