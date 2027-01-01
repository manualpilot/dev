import type { Search } from "./types.ts";

/** The part of a search that tells what a text has to have. */
export type SearchPattern = Pick<Search, "pattern" | "isRegex" | "isCaseSensitive">;

/** Makes a regular expression that only finds this text. */
export function escapePattern(text: string) {
  return text.replace(/[\\^$.*+?()[\]{}|/]/g, "\\$&");
}

/**
 * Makes the regular expression that finds all matches in a text. Throws a SyntaxError if the pattern is not one. The web
 * app uses this too.
 */
export function toRegExp({ pattern, isRegex, isCaseSensitive }: SearchPattern) {
  const source = isRegex ? pattern : escapePattern(pattern);
  const flags = isCaseSensitive ? "g" : "gi";
  try {
    // This one knows what \p{L} is, and that an emoji is one character.
    return new RegExp(source, `${flags}u`);
  } catch {
    // The other one takes more, such as a - with a \ before it.
    return new RegExp(source, flags);
  }
}
