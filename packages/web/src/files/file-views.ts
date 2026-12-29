import { randomId } from "@mantine/hooks";
import type {
  BufferDocumentName,
  BufferId,
  FileDocumentName,
  QueryDocumentName,
  SessionDocumentName,
} from "@manualpilot/mp-dev-server/documents";
import { BUFFER_VIEW_PREFIX, FILE_VIEW_PREFIX } from "@manualpilot/mp-dev-server/tabs";
import { isQueryId } from "../databases/query-views.ts";

/** The id of the view for a file, by its path as in FileNode. It is encoded, as the ids of elements have no spaces. */
export function toFileViewId(path: string) {
  return FILE_VIEW_PREFIX + encodeURIComponent(path);
}

/** The path of the file that a view is for, if it is for one. */
export function toFilePath(id: string) {
  return id.startsWith(FILE_VIEW_PREFIX) ? decodeURIComponent(id.slice(FILE_VIEW_PREFIX.length)) : undefined;
}

/** The id of the view for a new buffer, which no other has. */
export function createBufferId() {
  return randomId(BUFFER_VIEW_PREFIX) as BufferId;
}

export function isBufferId(id: string): id is BufferId {
  return id.startsWith(BUFFER_VIEW_PREFIX);
}

/** The name that a buffer has at first, with the time of this computer, as in "Buffer_2026-12-28_09:05:00". */
export function nameBuffer(now: Date) {
  const local = new Date(now.getTime() - now.getTimezoneOffset() * 60_000);
  return `Buffer_${local.toISOString().slice(0, 19).replace("T", "_")}`;
}

/** The name of the document with the text that a view is for, if it is for a file, a buffer or a query. */
export function toTextName(
  session: SessionDocumentName,
  id: string,
): FileDocumentName | BufferDocumentName | QueryDocumentName | undefined {
  if (isBufferId(id) || isQueryId(id)) return `${session}:${id}`;
  const path = toFilePath(id);
  return path === undefined ? undefined : `${session}/${path}`;
}
