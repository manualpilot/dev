import { readdir, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { isAbsolute, join, relative, resolve } from "node:path";

const MAX_SUGGESTIONS = 100;

/** Replaces a ~ at the start of a path by the home directory of the user that runs the server. */
export function expandHome(path: string) {
  return path === "~" || path.startsWith("~/") ? homedir() + path.slice(1) : path;
}

/** The other way around: starts a path with ~ if it is in the home directory. */
function shortenHome(path: string) {
  const fromHome = relative(homedir(), path);
  return fromHome === ".." || fromHome.startsWith("../") ? path : join("~", fromHome);
}

/** Finds what is wrong with the path of a directory, whether or not that exists. */
export function findPathError(path: string) {
  if (!path) return "Enter a directory";
  if (!isAbsolute(path)) return "Enter the full path, starting with / or ~";
}

/** Finds what is wrong with the path of a new worktree, which only goes where there are no files yet. */
export async function findWorktreePathError(path: string) {
  const pathError = findPathError(path);
  if (pathError) return pathError;
  const directory = resolve(path);
  // Whatever else is wrong with it, Git says when it makes the worktree.
  const entries = await readdir(directory).catch(() => []);
  if (entries.length > 0) return `'${directory}' is not empty`;
}

export async function isDirectory(path: string) {
  const stats = await stat(path).catch(() => null);
  return stats?.isDirectory() ?? false;
}

/**
 * Finds the directories that a path can go on to while it is being typed, and also the files if it can be for one. What
 * follows its last / is the start of a name, in upper or lower case. They are full paths, or start with ~ if the typed
 * one does. Those of directories have a / at the end to go on from.
 */
export async function suggestPaths(typed: string, withFiles = false) {
  const path = expandHome(typed === "~" ? "~/" : typed);
  if (!isAbsolute(path)) return [];
  const nameIndex = path.lastIndexOf("/") + 1;
  const parent = resolve(path.slice(0, nameIndex));
  const start = path.slice(nameIndex);

  // A parent that does not exist, or that the server cannot read, has nothing to suggest.
  const entries = await readdir(parent, { withFileTypes: true }).catch(() => []);
  const matches = entries.filter(
    ({ name }) =>
      name.toLowerCase().startsWith(start.toLowerCase()) &&
      // It is there already.
      name !== start &&
      // Hidden ones only show when asked for.
      (start.startsWith(".") || !name.startsWith(".")),
  );
  const found = await Promise.all(
    matches.map(async (entry) => {
      const child = join(parent, entry.name);
      // It can also be a link to one of them.
      const target = entry.isDirectory() || entry.isFile() ? entry : await stat(child).catch(() => null);
      if (!target?.isDirectory() && !(withFiles && target?.isFile())) return [];
      return [`${typed.startsWith("~") ? shortenHome(child) : child}${target.isDirectory() ? "/" : ""}`];
    }),
  );
  return found
    .flat()
    .sort((a, b) => a.localeCompare(b))
    .slice(0, MAX_SUGGESTIONS);
}
