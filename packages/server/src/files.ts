import { type FSWatcher, watch } from "node:fs";
import { readdir } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import type { Map as SharedMap } from "yjs";
import { isDirectory } from "./directories.ts";
import { compareFiles } from "./file-order.ts";
import { type FileChange, findChanges, findIgnored, findIndexDirectory } from "./git.ts";
import type { Run } from "./run.ts";

/** A file or a directory in a worktree. */
export interface FileNode {
  name: string;
  /** From the directory of the worktree. That of a directory has a / at the end. */
  path: string;
  /** Whether Git ignores it, or a directory that it is in. */
  ignored?: true;
  /** What happened to it since the last commit, if anything. */
  change?: FileChange;
  /** What is in it, for an open directory. */
  children?: Files;
}

/** What Git says about the files in a directory. */
interface Changes {
  /** The path of the directory, which those of the files start from. */
  root: string;
  found: Map<string, FileChange>;
}

/** What is in a directory, with the directories first. It is null if the server cannot read that. */
export type Files = readonly FileNode[] | null;

/** In milliseconds. Changes often come many at a time, and this is how long the first one waits for the others. */
const DELAY = 100;

/** In milliseconds. How long it takes to look again for changes in the directories that are not watched. */
const CHANGES_DELAY = 2000;

/** Has the place of a path among the watchers, for the index and the last commit of Git. It is never in the list. */
const INDEX = ".git/";

/**
 * Lists what is in a directory, and in the directories below it that are open, for as long as it is not stopped. Calls
 * back with the list at first, and each time that it is another one. Only the directories in the list are watched, as
 * all of them can be too many. What Git says about the others is looked up every now and then.
 */
export function watchFiles(
  run: Run,
  directory: string,
  open: SharedMap<unknown>,
  onChange: (files: Files) => void,
) {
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

  /** The names of what Git ignores in each directory, by the path of that. */
  const ignoredNames = new Map<string, Set<string>>();

  /** Git does not ignore the files in its index, and compares them with the last commit, so a change there can show. */
  const watchIndex = async () => {
    if (watchers.has(INDEX)) return;
    const indexDirectory = await findIndexDirectory(run, directory);
    if (indexDirectory === undefined || stopped) return;
    const watcher = tryWatch(indexDirectory, (_, name) => {
      // Git takes this lock whenever there is another last commit, also if the name of the branch stays the same.
      if (name === "index" || name === "HEAD.lock") updateSoon();
    });
    if (watcher) watchers.set(INDEX, watcher);
  };

  /** What Git last said about the whole worktree. */
  let lastChanges = new Map<string, FileChange>();

  /** The changes are those of the repository that it is in, unless it can be in another one than its parent. */
  const listDirectory = async (
    path: string,
    listed: Set<string>,
    { isIgnored = false, parentChanges }: { isIgnored?: boolean; parentChanges?: Changes } = {},
  ): Promise<Files> => {
    // It is watched before it is read, so that no change goes unseen.
    if (!stopped && !watchers.has(path)) {
      const watcher = tryWatch(join(directory, path), (event, name) => {
        const child = `${path}${name}/`;
        // Something was written to a file. If Git ignores that, it only shows if it tells Git what to ignore. For a
        // directory this is about who can read it.
        const isIgnoredName = name !== null && ignoredNames.get(path)?.has(name);
        if (event === "change" && isIgnoredName && name !== ".gitignore" && !open.has(child)) return;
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
    const readChanges = async (): Promise<Changes> => {
      if (isIgnored) return { root: path, found: new Map() };
      if (parentChanges && entries.length === all.length) return parentChanges;
      return { root: path, found: await findChanges(run, join(directory, path)) };
    };
    const [ignored, changes] = await Promise.all([
      isIgnored ? new Set(names) : findIgnored(run, join(directory, path), names),
      readChanges(),
    ]);
    ignoredNames.set(path, ignored);
    if (path === "") lastChanges = changes.found;
    const nodes = await Promise.all(
      entries.map(async (entry): Promise<FileNode> => {
        const { name } = entry;
        const child = path + name;
        // It can also be a link to a directory.
        const isParent =
          entry.isDirectory() || (entry.isSymbolicLink() && (await isDirectory(join(directory, child))));
        const key = child.slice(changes.root.length);
        // For Git, a link is a file.
        const change = changes.found.get(isParent && !entry.isSymbolicLink() ? `${key}/` : key);
        const node = {
          name,
          path: isParent ? `${child}/` : child,
          ...(ignored.has(name) && { ignored: true as const }),
          ...(change && { change }),
        };
        if (!isParent || !open.has(node.path)) return node;
        const children = await listDirectory(node.path, listed, {
          isIgnored: ignored.has(name),
          parentChanges: entry.isSymbolicLink() ? undefined : changes,
        });
        return { ...node, children };
      }),
    );
    return nodes.sort(compareFiles);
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

  let changesTimer: ReturnType<typeof setTimeout> | undefined;
  /** Waits after each time, as this can take long in a large repository. */
  const checkChangesLater = () => {
    changesTimer = setTimeout(async () => {
      const found = await findChanges(run, directory);
      if (stopped) return;
      if (!isDeepStrictEqual(found, lastChanges)) update();
      checkChangesLater();
    }, CHANGES_DELAY);
    changesTimer.unref();
  };
  checkChangesLater();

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
      clearTimeout(changesTimer);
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
