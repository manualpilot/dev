import type { FileNode } from "./files.ts";

/** Puts what is in a directory in order, with the directories first. The web app uses this too. */
export function compareFiles(a: FileNode, b: FileNode) {
  const isFile = ({ path }: FileNode) => Number(!path.endsWith("/"));
  return isFile(a) - isFile(b) || a.name.localeCompare(b.name);
}
