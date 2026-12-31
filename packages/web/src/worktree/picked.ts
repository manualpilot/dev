import type { DirectoryContent } from "./dropped.ts";

/** A directory that the user picked. */
export interface PickedDirectory {
  name: string;
  content: DirectoryContent;
}

/** Has the user pick files, or a directory, as browsers have no dialog for both. It has to be right after a click. */
export function pickFiles(isDirectory: boolean, onPick: (picked: (File | PickedDirectory)[]) => void) {
  const input = document.createElement("input");
  input.type = "file";
  input.multiple = true;
  input.webkitdirectory = isDirectory;
  input.hidden = true;
  input.addEventListener("cancel", () => input.remove());
  input.addEventListener("change", () => {
    input.remove();
    onPick(sortPicked([...(input.files ?? [])]));
  });
  // Outside of the page, some browsers forget about it while the user picks.
  document.body.append(input);
  input.click();
}

/** Puts files back in the directories that they were picked with. */
export function sortPicked(files: readonly File[]) {
  const byDirectory = Map.groupBy(files, (file) => file.webkitRelativePath.replace(/\/.*/s, ""));
  return [...byDirectory].flatMap(([name, inside]): (File | PickedDirectory)[] =>
    name === "" ? inside : [{ name, content: toContent(inside) }],
  );
}

/** Leaves out what Git keeps there. The browser does not tell about directories that have no files. */
function toContent(all: readonly File[]): DirectoryContent {
  const directories = new Set<string>();
  const files = all.flatMap((file) => {
    const names = file.webkitRelativePath.split("/").slice(1);
    if (names.includes(".git")) return [];
    for (let depth = 1; depth < names.length; depth++) directories.add(names.slice(0, depth).join("/"));
    return [{ path: names.join("/"), file }];
  });
  return { directories: [...directories], files };
}
