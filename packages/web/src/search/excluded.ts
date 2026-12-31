/**
 * Makes the glob for what was typed as a pattern to exclude. A part of a name is enough, so it gets wildcards on both
 * sides. One that has a wildcard, or a / as in a path, stays as it is.
 */
export function toExcludedGlob(typed: string) {
  const text = typed.trim();
  return text === "" || /[*?[{/]/.test(text) ? text : `*${text}*`;
}
