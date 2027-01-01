/** The names that links use for the headings of a text, in the order of those. They are the same as on GitHub. */
export function nameHeadings(headings: readonly string[]) {
  /** How many more there are of each name. */
  const counts = new Map<string, number>();
  return headings.map((heading) => {
    const name = heading
      .trim()
      .toLowerCase()
      .replace(/[^\p{Alphabetic}\p{M}\p{Nd}\p{Pc} -]/gu, "")
      .replaceAll(" ", "-");
    let unique = name;
    // Another heading can also have a number at its end.
    while (counts.has(unique)) {
      const count = (counts.get(name) ?? 0) + 1;
      counts.set(name, count);
      unique = `${name}-${count}`;
    }
    counts.set(unique, 0);
    return unique;
  });
}

/** The lines of a file that an anchor is for, as in L10 or L10-L20, if it is for those. */
export function toLines(anchor: string) {
  const [, start, end = start] = /^L(\d+)(?:C\d+)?(?:-L(\d+)(?:C\d+)?)?$/.exec(anchor) ?? [];
  return start === undefined ? undefined : { start: Number(start), end: Number(end) };
}
