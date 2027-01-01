import { type FSWatcher, watch } from "node:fs";
import { readdir } from "node:fs/promises";
import { join } from "node:path";
import type { FileChange } from "./client.ts";

/** In milliseconds. Changes often come many at a time. */
const DELAY = 50;
/** Changes in what is beyond this go unseen, as the system only allows so many watchers. */
const MAX_DIRECTORIES = 30_000;
/** How many directories are read at a time. */
const CONCURRENCY = 16;

interface Directory {
  watcher: FSWatcher | undefined;
  /** What is in it, by name, and whether that is a directory itself. */
  entries: Map<string, boolean>;
}

/**
 * Watches all files in a directory and below it, and calls back with what happens to them, by their full paths. Links are
 * not followed. What Git keeps is left out, and so is what Cargo builds.
 */
export function watchTree(
  root: string,
  onChange: (changes: FileChange[]) => void,
  maxDirectories = MAX_DIRECTORIES,
) {
  const directories = new Map<string, Directory>();
  /** What has changed in each directory since the last time. */
  let changed = new Map<string, Set<string>>();
  let isStopped = false;

  /** Starts to watch a directory with all that is below it. Returns the paths of the files. */
  const add = async (start: string) => {
    const files: string[] = [];
    // Those with packages come last, as there can be many.
    const queues: [string[], string[]] = [[start], []];
    const addOne = async (directory: string) => {
      if (isStopped || directories.has(directory) || directories.size >= maxDirectories) return;
      const entry: Directory = { watcher: undefined, entries: new Map() };
      directories.set(directory, entry);
      // It is watched before it is read, so that no change goes unseen.
      entry.watcher = tryWatch(directory, (name) => {
        const names = changed.get(directory) ?? new Set();
        changed.set(directory, names.add(name));
        updateSoon();
      });
      const found = await readDirectory(directory);
      if (!found) return drop(directory);
      entry.entries = found;
      for (const [name, isDirectory] of found) {
        const path = join(directory, name);
        if (!isDirectory) files.push(path);
        else queues[name === "node_modules" ? 1 : 0].push(path);
      }
    };
    while (!isStopped) {
      const queue = queues[0].length > 0 ? queues[0] : queues[1];
      if (queue.length === 0) break;
      await Promise.all(queue.splice(0, CONCURRENCY).map(addOne));
    }
    return files;
  };

  /** Stops to watch a directory with all that is below it. Returns the paths of the files that it had. */
  const drop = (start: string) => {
    const files: string[] = [];
    const visit = (directory: string) => {
      const entry = directories.get(directory);
      if (!entry) return;
      directories.delete(directory);
      changed.delete(directory);
      entry.watcher?.close();
      for (const [name, isDirectory] of entry.entries) {
        const path = join(directory, name);
        if (isDirectory) visit(path);
        else files.push(path);
      }
    };
    visit(start);
    return files;
  };

  const compare = async (directory: string, names: ReadonlySet<string>) => {
    const entry = directories.get(directory);
    const now = entry && (await readDirectory(directory));
    // If it is gone, that shows in the one that it was in.
    if (!entry || !now || directories.get(directory) !== entry) return [];
    const before = entry.entries;
    entry.entries = now;
    const changes: FileChange[] = [];
    for (const name of new Set([...names, ...before.keys(), ...now.keys()])) {
      const path = join(directory, name);
      const [was, is] = [before.get(name), now.get(name)];
      const isSame = was === is;
      if (isSame && (is === undefined || !names.has(name))) continue;
      if (isSame && is === false) {
        changes.push({ path, type: 2 });
        continue;
      }
      // There can be another directory in the place of one.
      const old = new Set(was === undefined ? [] : was ? drop(path) : [path]);
      const added = new Set(is === undefined ? [] : is ? await add(path) : [path]);
      for (const file of old) changes.push({ path: file, type: added.has(file) ? 2 : 3 });
      for (const file of added) if (!old.has(file)) changes.push({ path: file, type: 1 });
    }
    return changes;
  };

  let isUpdating = false;
  const update = async () => {
    if (isUpdating) return;
    isUpdating = true;
    while (changed.size > 0 && !isStopped) {
      const batch = changed;
      changed = new Map();
      const changes: FileChange[] = [];
      for (const [directory, names] of batch) changes.push(...(await compare(directory, names)));
      if (changes.length > 0 && !isStopped) onChange(changes);
    }
    isUpdating = false;
  };
  let timer: ReturnType<typeof setTimeout> | undefined;
  const updateSoon = () => {
    timer ??= setTimeout(() => {
      timer = undefined;
      void update();
    }, DELAY);
  };

  return {
    /** Resolves once all of it is watched. */
    ready: add(root).then(() => {}),
    stop: () => {
      isStopped = true;
      clearTimeout(timer);
      for (const { watcher } of directories.values()) watcher?.close();
      directories.clear();
    },
  };
}

/** Returns undefined if it cannot be read, or if nothing in it matters. */
async function readDirectory(directory: string) {
  const entries = await readdir(directory, { withFileTypes: true }).catch(() => undefined);
  if (!entries) return;
  const isBuild = directory.endsWith("/target") && entries.some(({ name }) => name === "CACHEDIR.TAG");
  if (isBuild) return new Map<string, boolean>();
  const own = entries.filter(({ name }) => name !== ".git");
  return new Map(own.map((entry) => [entry.name, entry.isDirectory()]));
}

/** That fails if the server cannot read it, or if the system does not allow more watchers. */
function tryWatch(directory: string, onEvent: (name: string) => void) {
  try {
    const watcher = watch(directory, { persistent: false }, (_, name) => {
      if (name !== null) onEvent(name);
    });
    // Without a listener, an error would stop the server.
    watcher.on("error", () => watcher.close());
    return watcher;
  } catch {}
}
