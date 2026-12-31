import type { Search } from "./types.ts";

/**
 * Makes the regular expression that finds all matches in a text. Throws a SyntaxError if the pattern is not one. The web
 * app uses this too.
 */
export function toRegExp({ pattern, isRegex, isCaseSensitive }: Search) {
  const source = isRegex ? pattern : pattern.replace(/[\\^$.*+?()[\]{}|/]/g, "\\$&");
  const flags = isCaseSensitive ? "g" : "gi";
  try {
    // This one knows what \p{L} is, and that an emoji is one character.
    return new RegExp(source, `${flags}u`);
  } catch {
    // The other one takes more, such as a - with a \ before it.
    return new RegExp(source, flags);
  }
}
