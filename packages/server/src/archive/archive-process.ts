import {
  closeSync,
  constants,
  fstatSync,
  lstatSync,
  openSync,
  readdirSync,
  readlinkSync,
  readSync,
  type Stats,
  statSync,
} from "node:fs";
import { basename } from "node:path";
import { CHECK } from "./archive-command.ts";
import { type ZipEntry, zip } from "./zip.ts";

/** In bytes. This is how much of a file is read, and about how much is written, at a time. */
const CHUNK_SIZE = 1024 * 1024;

/**
 * Writes an archive of a directory, by its path from the one that this is started in. That can take long, so the server
 * does not do it itself. The process can also be in a sandbox, where links lead nowhere else. With "check", it only
 * writes the path of something that it cannot read, if there is any.
 */
export async function runArchiveProcess([directory = "", action]: string[]) {
  if (action === CHECK) return void (await Bun.write(Bun.stdout, findUnreadable(directory) ?? ""));
  const output = Bun.stdout.writer();
  let waiting = 0;
  for (const chunk of zip(listEntries(directory))) {
    output.write(chunk);
    waiting += chunk.length;
    if (waiting < CHUNK_SIZE) continue;
    // The one that reads it can be slow.
    await output.flush();
    waiting = 0;
  }
  await output.end();
}

/** Finds something that would stop an archive of a directory, and returns the path of that. */
export function findUnreadable(directory: string) {
  try {
    for (const _ of listEntries(directory));
  } catch (error) {
    return (error as NodeJS.ErrnoException).path ?? directory;
  }
}

/**
 * Lists a directory, which can also be a link to one, with all that is in it. The paths start with its name. Links in it
 * are not followed. What Git keeps there is left out, and so is what is not a file, a directory or a link. Throws if
 * something cannot be read.
 */
export function listEntries(directory: string) {
  return listEntry(directory, basename(directory), statSync(directory));
}

/** A file is only open until the next entry. */
function* listEntry(place: string, path: string, stats: Stats): Generator<ZipEntry> {
  const { mode, mtimeMs: modified } = stats;
  if (stats.isSymbolicLink()) {
    yield { path, mode, modified, content: Buffer.from(readlinkSync(place)) };
  } else if (stats.isDirectory()) {
    const names = readdirSync(place).sort();
    yield { path: `${path}/`, mode, modified, content: new Uint8Array() };
    for (const name of names) {
      if (name === ".git") continue;
      const child = `${place}/${name}`;
      try {
        yield* listEntry(child, `${path}/${name}`, lstatSync(child));
      } catch (error) {
        // It can be gone by now.
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      }
    }
  } else if (stats.isFile()) {
    // There can be a pipe in its place now, which would wait for something to open the other end.
    const file = openSync(place, constants.O_RDONLY | constants.O_NONBLOCK);
    try {
      const { size } = fstatSync(file);
      yield { path, mode, modified, content: { size, read: () => readFile(file, size) } };
    } finally {
      closeSync(file);
    }
  }
}

/** Not more than the size, as something can still write to it. */
function* readFile(file: number, size: number) {
  for (let left = size; left > 0; ) {
    const chunk = Buffer.allocUnsafe(Math.min(left, CHUNK_SIZE));
    const length = readSync(file, chunk);
    if (length === 0) return;
    left -= length;
    yield chunk.subarray(0, length);
  }
}
