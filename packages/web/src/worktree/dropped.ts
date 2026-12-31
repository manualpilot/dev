/** Something that was dropped on the page, from outside of it. */
export type Dropped = FileSystemEntry | File;

/** What is in a directory. The paths are from there, and have no / at the end. */
export interface DirectoryContent {
  /** Each of them comes after the one that it is in. */
  directories: string[];
  files: { path: string; file: Exclude<Dropped, FileSystemDirectoryEntry> }[];
}

/** Whether what is dragged comes from outside of the page. What that is, the browser only tells once it is dropped. */
export function hasFiles({ types }: Pick<DataTransfer, "types">) {
  return types.includes("Files");
}

/** Finds the files and directories that were dropped. After the event, the browser does not have them anymore. */
export function takeDropped({ items }: Pick<DataTransfer, "items">): Dropped[] {
  // Something that is not on a disk, such as an image from another page, only is a file.
  return [...items].flatMap((item) => item.webkitGetAsEntry() ?? item.getAsFile() ?? []);
}

export function isDirectoryEntry(dropped: Dropped): dropped is FileSystemDirectoryEntry {
  return "isDirectory" in dropped && dropped.isDirectory;
}

/** Throws if the browser cannot read it. */
export async function toFile(dropped: Exclude<Dropped, FileSystemDirectoryEntry>) {
  if (dropped instanceof File) return dropped;
  return new Promise<File>((resolve, reject) => (dropped as FileSystemFileEntry).file(resolve, reject));
}

/** Lists all that is in a directory, but not what Git keeps there. Throws if the browser cannot read it. */
export async function listDirectory(directory: FileSystemDirectoryEntry): Promise<DirectoryContent> {
  const content: DirectoryContent = { directories: [], files: [] };
  const add = async (parent: FileSystemDirectoryEntry, start: string) => {
    for (const entry of await readEntries(parent)) {
      if (entry.name === ".git") continue;
      const path = start + entry.name;
      if (isDirectoryEntry(entry)) {
        content.directories.push(path);
        await add(entry, `${path}/`);
      } else content.files.push({ path, file: entry });
    }
  };
  await add(directory, "");
  return content;
}

async function readEntries(directory: FileSystemDirectoryEntry) {
  const reader = directory.createReader();
  const entries: FileSystemEntry[] = [];
  // It gives some of them at a time, and none at the end.
  while (true) {
    const some = await new Promise<FileSystemEntry[]>((resolve, reject) =>
      reader.readEntries(resolve, reject),
    );
    if (some.length === 0) return entries;
    entries.push(...some);
  }
}
