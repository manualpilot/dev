import type { FileNode } from "@manualpilot/develop-server/files";
import { collectIconNames } from "@manualpilot/develop-server/icons" with { type: "macro" };

export type ColorScheme = "light" | "dark";

const NAMES = collectIconNames();
// A file can also have the name of something that every object has, such as "constructor".
const FILES = new Map(Object.entries(NAMES.files));
const EXTENSIONS = new Map(Object.entries(NAMES.extensions));
const DIRECTORIES = new Map(Object.entries(NAMES.directories));
const LIGHT = new Map(Object.entries(NAMES.light));

/** Finds the URL of the icon for a file, or for a directory, which can be open. */
export function findIcon(
  { name, path }: Pick<FileNode, "name" | "path">,
  { isOpen, scheme }: { isOpen: boolean; scheme: ColorScheme },
) {
  const key = name.toLowerCase();
  const icon = path.endsWith("/") ? (DIRECTORIES.get(key) ?? "default_folder") : findFileIcon(key);
  const shown = (scheme === "light" && LIGHT.get(icon)) || icon;
  return `/api/icons/${shown}${isOpen ? "_opened" : ""}`;
}

/** The longest extension that has an icon counts: "d.ts" comes before "ts". */
function findFileIcon(name: string) {
  const [, ...parts] = name.split(".");
  const extensions = parts.map((_, index) => parts.slice(index).join("."));
  const extension = extensions.find((candidate) => EXTENSIONS.has(candidate));
  return FILES.get(name) ?? EXTENSIONS.get(extension ?? "") ?? "default_file";
}
