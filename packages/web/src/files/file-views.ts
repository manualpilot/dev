const PREFIX = "file:";

/** The id of the view for a file, by its path as in FileNode. It is encoded, as the ids of elements have no spaces. */
export function toFileViewId(path: string) {
  return PREFIX + encodeURIComponent(path);
}

/** The path of the file that a view is for, if it is for one. */
export function toFilePath(id: string) {
  return id.startsWith(PREFIX) ? decodeURIComponent(id.slice(PREFIX.length)) : undefined;
}
