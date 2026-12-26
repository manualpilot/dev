import { type FSWatcher, watch } from "node:fs";
import { readdir } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import type { Map as SharedMap } from "yjs";
import { isDirectory } from "./directories.ts";
import { findIgnored, findIndexDirectory } from "./git.ts";

/** A file or a directory in a worktree. */
export interface FileNode {
  name: string;
  /** From the directory of the worktree. That of a directory has a / at the end. */
  path: string;
  /** Whether Git ignores it, or a directory that it is in. */
  ignored?: true;
  /** What is in it, for an open directory. */
  children?: Files;
}

/** What is in a directory, with the directories first. It is null if the server cannot read that. */
export type Files = readonly FileNode[] | null;

/** In milliseconds. Changes often come many at a time, and this is how long the first one waits for the others. */
const DELAY = 100;

/** Has the place of a path among the watchers, for the index of Git. It is never in the list. */
const INDEX = ".git/";

/**
 * Lists what is in a directory, and in the directories below it that are open, for as long as it is not stopped. Calls
 * back with the list at first, and each time that it is another one. Only the directories in the list are watched, as
 * all of them can be too many.
 */
export function watchFiles(directory: string, open: SharedMap<unknown>, onChange: (files: Files) => void) {
  let files: Files | undefined;
  let stopped = false;

  /** By the path of the directory, which is "" for the one that everything is in. */
  const watchers = new Map<string, FSWatcher>();
  /** Stops to watch a directory and those below it. */
  const drop = (path: string) => {
    for (const [key, watcher] of watchers) {
      if (!key.startsWith(path)) continue;
      watcher.close();
      watchers.delete(key);
    }
  };

  /** Git does not ignore the files in its index, so a change there can show. */
  const watchIndex = async () => {
    if (watchers.has(INDEX)) return;
    const indexDirectory = await findIndexDirectory(directory);
    if (indexDirectory === undefined || stopped) return;
    const watcher = tryWatch(indexDirectory, (_, name) => {
      if (name === "index") updateSoon();
    });
    if (watcher) watchers.set(INDEX, watcher);
  };

  const listDirectory = async (path: string, listed: Set<string>, isIgnored = false): Promise<Files> => {
    // It is watched before it is read, so that no change goes unseen.
    if (!stopped && !watchers.has(path)) {
      const watcher = tryWatch(join(directory, path), (event, name) => {
        const child = `${path}${name}/`;
        // Something was written to a file, which only shows if that tells Git what to ignore. For a directory this is
        // about who can read it.
        if (event === "change" && name !== ".gitignore" && !open.has(child)) return;
        // There may be another directory in its place now, which needs a watcher of its own.
        drop(child);
        updateSoon();
      });
      if (watcher) watchers.set(path, watcher);
    }
    listed.add(path);

    const all = await readdir(join(directory, path), { withFileTypes: true }).catch(() => null);
    if (!all) return null;
    // What Git keeps there is not part of the files.
    const entries = all.filter(({ name }) => name !== ".git");
    const names = entries.map(({ name }) => name);
    const ignored = isIgnored ? new Set(names) : await findIgnored(join(directory, path), names);
    const nodes = await Promise.all(
      entries.map(async (entry): Promise<FileNode> => {
        const { name } = entry;
        const child = path + name;
        const mark = ignored.has(name) ? { ignored: true as const } : {};
        // It can also be a link to a directory.
        const isParent =
          entry.isDirectory() || (entry.isSymbolicLink() && (await isDirectory(join(directory, child))));
        if (!isParent) return { name, path: child, ...mark };
        const node = { name, path: `${child}/`, ...mark };
        if (!open.has(node.path)) return node;
        return { ...node, children: await listDirectory(node.path, listed, ignored.has(name)) };
      }),
    );
    const isFile = (node: FileNode) => Number(!node.path.endsWith("/"));
    return nodes.sort((a, b) => isFile(a) - isFile(b) || a.name.localeCompare(b.name));
  };

  let updating = false;
  let outdated = false;
  /** Makes the list again. If that is going on already, it happens once more after that. */
  const update = async () => {
    outdated = true;
    if (updating) return;
    updating = true;
    while (outdated && !stopped) {
      outdated = false;
      await watchIndex();
      const listed = new Set([INDEX]);
      const now = await listDirectory("", listed);
      if (stopped) break;
      for (const path of [...watchers.keys()]) if (!listed.has(path)) drop(path);
      if (isDeepStrictEqual(files, now)) continue;
      files = now;
      onChange(now);
    }
    updating = false;
  };

  let timer: ReturnType<typeof setTimeout> | undefined;
  const updateSoon = () => {
    timer ??= setTimeout(() => {
      timer = undefined;
      update();
    }, DELAY);
  };

  // The directory itself can also go, and come back.
  const parentWatcher = tryWatch(dirname(directory), (event, name) => {
    if (event === "change" || name !== basename(directory)) return;
    drop("");
    updateSoon();
  });
  open.observe(update);
  update();

  return {
    /** The last list, or undefined if there is none yet. */
    current: () => files,
    stop: () => {
      stopped = true;
      clearTimeout(timer);
      open.unobserve(update);
      parentWatcher?.close();
      drop("");
    },
  };
}

/**
 * Watches which files there are in a directory. That fails if the server cannot read it, or if the system does not
 * allow more watchers. Then changes in it only show together with others.
 */
function tryWatch(directory: string, onEvent: (event: "rename" | "change", name: string | null) => void) {
  try {
    const watcher = watch(directory, { persistent: false }, onEvent);
    // Without a listener, an error would stop the server.
    watcher.on("error", () => watcher.close());
    return watcher;
  } catch {}
}
