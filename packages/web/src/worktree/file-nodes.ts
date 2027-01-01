import { compareFiles } from "@manualpilot/mp-dev-server/file-order";
import type { FileNode, Files } from "@manualpilot/mp-dev-server/files";
import { isInPlace, toName, toParent } from "../files/paths.ts";

/** Takes something out of a list of files. */
export function removeNode(files: Files, path: string): Files {
  if (!files) return files;
  return files.flatMap((node) => {
    if (node.path === path) return [];
    if (!node.children || !isInPlace(path, node.path)) return [node];
    return [{ ...node, children: removeNode(node.children, path) }];
  });
}

/** Gives something in a list of files another path. In a directory that is not open it does not show. */
export function moveNode(files: Files, from: string, to: string): Files {
  const node = findNode(files, from);
  if (!node) return files;
  const moved = { ...relocate(node, from, to), name: toName(to) };
  return insertNode(removeNode(files, from), toParent(to), moved);
}

/** Whether something is in a list of files, or can still be in a directory that the server has not sent yet. */
export function mayShow(files: Files | undefined, path: string): boolean {
  if (files === undefined) return true;
  const node = files?.find((candidate) => isInPlace(path, candidate.path));
  return node !== undefined && (node.path === path || mayShow(node.children, path));
}

function findNode(files: Files | undefined, path: string): FileNode | undefined {
  const node = files?.find((candidate) => isInPlace(path, candidate.path));
  return node?.path === path ? node : node && findNode(node.children, path);
}

function relocate(node: FileNode, from: string, to: string): FileNode {
  const path = to + node.path.slice(from.length);
  if (!node.children) return { ...node, path };
  return { ...node, path, children: node.children.map((child) => relocate(child, from, to)) };
}

function insertNode(files: Files, directory: string, added: FileNode): Files {
  if (!files) return files;
  // The server can have been faster.
  if (directory === "") return [...files.filter(({ path }) => path !== added.path), added].sort(compareFiles);
  return files.map((node) => {
    if (!node.children || !isInPlace(directory, node.path)) return node;
    const rest = node.path === directory ? "" : directory;
    return { ...node, children: insertNode(node.children, rest, added) };
  });
}
