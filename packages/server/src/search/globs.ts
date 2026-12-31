/**
 * Makes a function that tells whether a path goes with one of some globs. A glob counts in every directory, unless it
 * starts with a / or ./. The case does not matter.
 */
export function matchGlobs(globs: readonly string[]) {
  const all = globs.flatMap((glob) => {
    const path = glob
      .toLowerCase()
      .replace(/^\.?\/+/, "")
      .replace(/\/+$/, "");
    if (path === "") return [];
    return [new Bun.Glob(/^\.?\//.test(glob) ? path : `**/${path}`)];
  });
  return (path: string) => {
    const lowerPath = path.toLowerCase();
    return all.some((glob) => glob.match(lowerPath));
  };
}
