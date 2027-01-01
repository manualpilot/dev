/*
 * These work with paths as in FileNode: from the worktree, and with a / at the end for a directory. The path of the
 * worktree itself is "".
 */

/** The directory that something is in. */
export function toParent(path: string) {
  return path.replace(/[^/]+\/?$/, "");
}

export function toName(path: string) {
  return path.slice(toParent(path).length).replace("/", "");
}

/** The directory that something goes to when it is put on a path: the one that has it, or the one that a file is in. */
export function toDirectory(path: string) {
  return path === "" || path.endsWith("/") ? path : toParent(path);
}

/** Whether something has a path, or is in the directory that has it. */
export function isInPlace(path: string, place: string) {
  return path === place || (place.endsWith("/") && path.startsWith(place));
}

/** The path that something has after what is in one place moves to another. */
export function movePath(path: string, from: string, to: string) {
  return isInPlace(path, from) ? to + path.slice(from.length) : path;
}

/** The path that something gets in a directory. */
export function putInto(path: string, directory: string) {
  return directory + path.slice(toParent(path).length);
}

/** Whether something can move to a directory, which is not the one that it is in already. */
export function canMoveInto(path: string, directory: string) {
  return toParent(path) !== directory && !isInPlace(directory, path);
}

/**
 * The path of the file that a link in a directory leads to. One with a / at the start is from the worktree. Returns
 * undefined if it leads to something else, such as a website, a directory, or a place outside of the worktree.
 */
export function followLink(link: string, directory: string) {
  if (/^([a-z][a-z\d+.-]*:|\/\/)/i.test(link)) return;
  const target = decode(link.replace(/[?#].*$/s, ""));
  if (/(^|\/)\.{0,2}$/.test(target)) return;
  const names: string[] = [];
  for (const name of (target.startsWith("/") ? target : directory + target).split("/")) {
    if (name === "..") {
      if (names.pop() === undefined) return;
    } else if (name !== "" && name !== ".") names.push(name);
  }
  // The server does not show what Git keeps there.
  return names.includes(".git") ? undefined : names.join("/");
}

/** The name of the part that a link leads to, in its own file or in another one. "" is for the start of that. */
export function toAnchor(link: string) {
  const index = link.indexOf("#");
  return index === -1 ? undefined : decode(link.slice(index + 1));
}

/** A link can also have a % that is only that. */
function decode(link: string) {
  try {
    return decodeURIComponent(link);
  } catch {
    return link;
  }
}
