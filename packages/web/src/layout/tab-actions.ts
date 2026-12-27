import type { SessionDocumentName } from "@manualpilot/develop-server/documents";
import { api } from "../api.ts";
import { toFilePath } from "../files/file-views.ts";
import { createFile, moveFile, saveFile } from "../files/open-files.ts";
import { toParent } from "../files/paths.ts";
import type { TabView } from "./useTabAreas.ts";

/**
 * Has the server give the file of a tab another name, in the directory that it is in. A new file is made at the top of
 * the worktree. Returns the path that it has now, or undefined if it cannot have this name.
 */
export async function saveFileName(session: SessionDocumentName, { id }: TabView, name: string) {
  if (name.includes("/")) return;
  const path = toFilePath(id);
  if (path === undefined) return (await createFile(`${session}/${name}`)) ? name : undefined;
  const newPath = toParent(path) + name;
  const problem = await moveFile(`${session}/${path}`, `${session}/${newPath}`);
  return problem === undefined ? newPath : undefined;
}

/** Finds out what would be lost if a tab closes, if anything. If it is for a file, that is saved. */
export async function findCloseProblem(session: SessionDocumentName, id: string) {
  const path = toFilePath(id);
  if (path !== undefined) {
    return (await saveFile(`${session}/${path}`)) ? undefined : "The server could not save this file";
  }
  const { data } = await api.terminals.process.get({ query: { name: `${session}/${id}` } });
  if (!data) return "The server could not tell whether a program is running";
  return data.process === null ? undefined : `${data.process} is running`;
}
