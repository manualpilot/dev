import type { Dirent } from "node:fs";
import { readdir } from "node:fs/promises";
import { join } from "node:path";
import { isDirectory } from "../directories.ts";
import { compareFiles } from "../file-order.ts";
import { runDirectly } from "../run.ts";
import { decode, isText, MAX_SIZE } from "../text-format.ts";
import { matchGlobs } from "./globs.ts";
import { toRegExp } from "./pattern.ts";
import type { FoundFile, FoundLine, Range, Search, SearchResult } from "./types.ts";

/** How many names and lines a search can find. */
export const MAX_RESULTS = 2000;

/** In characters. Of a longer line, only this much shows. */
const MAX_TEXT = 300;

/** In characters. If there is more in a line before the first match, only the end of that shows. */
const MAX_BEFORE = 100;

/** How many files are read at the same time. */
const BATCH = 32;

interface Entry {
  name: string;
  path: string;
  /** Whether it is a file itself, and not only a link to one. */
  isFile: boolean;
  /** The same for a directory. */
  isDirectory: boolean;
}

/**
 * Searches the directory that it is started in. A regular expression can take forever, so in the server it would keep
 * everyone waiting, and nothing could stop it. The process can also be in a sandbox, where links lead nowhere else.
 */
export async function runSearchProcess() {
  const search: Search = await Bun.stdin.json();
  await Bun.write(Bun.stdout, JSON.stringify(await searchFiles(process.cwd(), search)));
}

/** Finds what is in a directory by the names and the lines of the files. What Git keeps there is left out. */
export async function searchFiles(directory: string, search: Search): Promise<SearchResult> {
  const pattern = toRegExp(search);
  const entries = await listEntries(directory, search.includesIgnored, matchGlobs(search.excluded));

  const files: FoundFile[] = [];
  let room = MAX_RESULTS;
  for (let start = 0; start < entries.length; start += BATCH) {
    const batch = entries.slice(start, start + BATCH);
    for (const file of await Promise.all(batch.map((entry) => searchEntry(directory, entry, pattern)))) {
      const names = file.name ? 1 : 0;
      const count = names + file.lines.length;
      if (count === 0) continue;
      if (count > room) {
        if (room > 0) files.push({ ...file, lines: file.lines.slice(0, room - names) });
        return { files, hasMore: true };
      }
      files.push(file);
      room -= count;
    }
  }
  return { files, hasMore: false };
}

/** Lists all that is in a directory, in the order that the worktree has. Links are not followed. */
async function listEntries(
  directory: string,
  includesIgnored: boolean,
  isExcluded: (path: string) => boolean,
) {
  const list = async (parent: string, ignoredAbove: ReadonlySet<string>): Promise<Entry[]> => {
    // It can be gone by now, or not be for this user to read.
    const all = await readdir(join(directory, parent), { withFileTypes: true }).catch((): Dirent[] => []);
    let ignored = ignoredAbove;
    // Another repository has files of its own to ignore.
    if (!includesIgnored && all.some(({ name }) => name === ".git")) {
      const paths = await listIgnored(join(directory, parent));
      ignored = new Set(paths.map((path) => parent + path));
    }
    const entries = await Promise.all(
      all.flatMap((entry) => {
        const path = parent + entry.name;
        const isLeftOut =
          entry.name === ".git" || ignored.has(path) || ignored.has(`${path}/`) || isExcluded(path);
        return isLeftOut ? [] : [toEntry(directory, path, entry)];
      }),
    );
    entries.sort((a, b) => compareFiles(a, b));
    const nested = await Promise.all(
      entries.map(async (entry) =>
        entry.isDirectory ? [entry, ...(await list(entry.path, ignored))] : [entry],
      ),
    );
    return nested.flat();
  };
  return list("", new Set());
}

async function toEntry(directory: string, path: string, entry: Dirent): Promise<Entry> {
  const isLinked = entry.isSymbolicLink() && (await isDirectory(join(directory, path)));
  return {
    name: entry.name,
    path: entry.isDirectory() || isLinked ? `${path}/` : path,
    isFile: entry.isFile(),
    isDirectory: entry.isDirectory(),
  };
}

/**
 * Lists what Git ignores in a repository, by the paths from there. That of a directory has a / at the end, and stands for
 * all that is in it.
 */
async function listIgnored(repository: string) {
  const options = ["--others", "--ignored", "--exclude-standard", "--directory", "-z"];
  const { stdout } = await runDirectly(["git", "ls-files", ...options], { cwd: repository });
  return (await new Response(stdout).text()).split("\0").slice(0, -1);
}

async function searchEntry(directory: string, { name, path, isFile }: Entry, pattern: RegExp) {
  const isNameFound = name.search(pattern) !== -1;
  const lines = isFile ? findLines(await readText(join(directory, path)), pattern) : [];
  return { path, ...(isNameFound && { name: cutLine(name, pattern, 0, name.length).matches }), lines };
}

/** Reads what the editor could show. There is no text otherwise. */
async function readText(path: string) {
  try {
    const file = Bun.file(path);
    if (file.size > MAX_SIZE) return "";
    const bytes = await file.bytes();
    return isText(bytes) ? decode(bytes).text : "";
  } catch {
    return "";
  }
}

export function findLines(text: string, pattern: RegExp): FoundLine[] {
  const lines: FoundLine[] = [];
  if (text === "") return lines;
  for (const [index, line] of text.split("\n").entries()) {
    const first = line.search(pattern);
    if (first === -1) continue;
    const indent = Math.min(line.search(/\S|$/), first);
    const offset = first - indent > MAX_BEFORE ? first - MAX_BEFORE / 2 : indent;
    lines.push({ number: index + 1, ...cutLine(line, pattern, offset, offset + MAX_TEXT) });
    // One more than there is room for, which tells that there is more.
    if (lines.length > MAX_RESULTS) break;
  }
  return lines;
}

/** Takes a part of a line, with the matches that start in it. */
function cutLine(line: string, pattern: RegExp, offset: number, end: number) {
  const matches: Range[] = [];
  for (const { index, 0: match } of line.matchAll(pattern)) {
    if (index >= end) break;
    if (match === "") continue;
    matches.push({ start: index - offset, end: Math.min(index + match.length, end) - offset });
  }
  return { text: line.slice(offset, end), offset, matches };
}
