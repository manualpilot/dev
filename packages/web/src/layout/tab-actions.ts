import type { SessionDocumentName } from "@manualpilot/mp-dev-server/documents";
import { api } from "../api.ts";
import { isQueryId } from "../databases/query-views.ts";
import { isBufferId, toExternalPath, toFilePath } from "../files/file-views.ts";
import { isBufferEmpty, isQueryWritten, moveFile, saveFile } from "../files/open-files.ts";
import { toParent } from "../files/paths.ts";
import { SEARCH_RESULTS_VIEW } from "../search/searches.ts";

/**
 * Has the server give a file another name, in the directory that it is in. Returns the path that it has now, or
 * undefined if it cannot have this name.
 */
export async function saveFileName(session: SessionDocumentName, path: string, name: string) {
  if (name.includes("/")) return;
  const newPath = toParent(path) + name;
  const problem = await moveFile(`${session}/${path}`, `${session}/${newPath}`);
  return problem === undefined ? newPath : undefined;
}

/** Finds out what would be lost if a tab closes, if anything. If it is for a file, that is saved. */
export async function findCloseProblem(session: SessionDocumentName, id: string) {
  if (id === SEARCH_RESULTS_VIEW || toExternalPath(id) !== undefined) return;
  if (isQueryId(id)) return (await isQueryWritten(`${session}:${id}`)) ? "Its query will be lost" : undefined;
  if (isBufferId(id)) {
    return (await isBufferEmpty(`${session}:${id}`)) ? undefined : "This buffer is not saved";
  }
  const path = toFilePath(id);
  if (path !== undefined) {
    return (await saveFile(`${session}/${path}`)) ? undefined : "The server could not save this file";
  }
  const { data } = await api.terminals.process.get({ query: { name: `${session}/${id}` } });
  if (!data) return "The server could not tell whether a program is running";
  return data.process === null ? undefined : `${data.process} is running`;
}
