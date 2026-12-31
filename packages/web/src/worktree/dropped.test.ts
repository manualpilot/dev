import { expect, test } from "bun:test";
import { listDirectory, takeDropped } from "./dropped.ts";

interface Tree {
  [name: string]: Tree | string;
}

/** What a browser has for a file or directory. It gives what is in a directory in parts. */
function entry(name: string, content: Tree | string): FileSystemEntry {
  if (typeof content === "string") return { name, isDirectory: false } as FileSystemEntry;
  const createReader = () => {
    const children = Object.entries(content).map(([name, inside]) => entry(name, inside));
    return { readEntries: (resolve: (some: FileSystemEntry[]) => void) => resolve(children.splice(0, 2)) };
  };
  return { name, isDirectory: true, createReader } as unknown as FileSystemEntry;
}

test("all that is in a directory is listed, with each directory after the one that it is in", async () => {
  const git = { config: "" };
  const src = { web: { "a.ts": "", empty: {} }, ".git": git, "b.ts": "", ".gitignore": "" };
  const directory = entry("top", { src, "c.ts": "", ".git": git, d: {} });
  const { directories, files } = await listDirectory(directory as FileSystemDirectoryEntry);
  expect(directories).toEqual(["src", "src/web", "src/web/empty", "d"]);
  expect(files.map(({ path }) => path)).toEqual(["src/web/a.ts", "src/b.ts", "src/.gitignore", "c.ts"]);
});

test("a directory that the browser cannot read is an error", () => {
  const createReader = () => ({
    readEntries: (_: unknown, reject: (e: Error) => void) => reject(new Error()),
  });
  const directory = { name: "a", isDirectory: true, createReader } as unknown as FileSystemDirectoryEntry;
  expect(listDirectory(directory)).rejects.toThrow();
});

test("what was dropped has an entry if it is on a disk, and is only a file otherwise", () => {
  const [onDisk, file] = [entry("a", ""), new File([], "b")];
  const items = [
    { webkitGetAsEntry: () => onDisk, getAsFile: () => new File([], "a") },
    { webkitGetAsEntry: () => null, getAsFile: () => file },
    // A text.
    { webkitGetAsEntry: () => null, getAsFile: () => null },
  ];
  expect(takeDropped({ items: items as unknown as DataTransferItemList })).toEqual([onDisk, file]);
});
