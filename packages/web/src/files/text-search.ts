import type { Range } from "@manualpilot/mp-dev-server/search";
import { type SearchPattern, toRegExp } from "@manualpilot/mp-dev-server/search-pattern";

export interface TextSearch extends SearchPattern {
  isWholeWord: boolean;
}

/** The editor also stops there. */
export const MAX_MATCHES = 19_999;

/**
 * Finds what is searched in each line of a text, up to that many. An empty match is not one of them. Returns undefined if
 * the pattern is not a regular expression.
 */
export function findMatches(text: string, search: TextSearch): Range[] | undefined {
  if (!search.pattern) return [];
  let pattern: RegExp;
  try {
    pattern = toRegExp(search);
  } catch {
    return;
  }
  const matches: Range[] = [];
  let lineStart = 0;
  for (const line of text.split("\n")) {
    for (const { 0: found, index } of line.matchAll(pattern)) {
      const end = index + found.length;
      if (!found || (search.isWholeWord && !(isWordEdge(line, index) && isWordEdge(line, end)))) continue;
      matches.push({ start: lineStart + index, end: lineStart + end });
      if (matches.length === MAX_MATCHES) return matches;
    }
    lineStart += line.length + 1;
  }
  return matches;
}

/** Whether a place in a text is not in the middle of a word. */
function isWordEdge(text: string, index: number) {
  // A character can take two of these.
  const [before, after] = [text.slice(Math.max(index - 2, 0), index), text.slice(index, index + 2)];
  return !/[\p{L}\p{M}\p{N}_]$/u.test(before) || !/^[\p{L}\p{M}\p{N}_]/u.test(after);
}
