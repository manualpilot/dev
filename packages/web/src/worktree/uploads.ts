import type { FileDocumentName, SessionDocumentName } from "@manualpilot/mp-dev-server/documents";
import { SharedStates, useSharedStates } from "../databases/shared-states.ts";
import { addDirectory, uploadFile } from "../files/open-files.ts";
import { type Dropped, isDirectoryEntry, listDirectory, toFile } from "./dropped.ts";
import type { FileProblem } from "./FileProblemModal.tsx";
import type { PickedDirectory } from "./picked.ts";

interface Uploads {
  /** How many of them go on now. */
  count: number;
  /** What went wrong with the last one, until that was shown. */
  problem?: FileProblem;
}

/** A file that is still to be sent. */
interface Upload {
  name: FileDocumentName;
  read: () => Promise<File>;
}

/** A browser only has six connections to a server, and the rest of the page needs some too. */
const MAX_AT_ONCE = 4;

/** By session. They go on when the panel shows another view, or the page another session. */
const uploads = new SharedStates<SessionDocumentName, Uploads>();

const change = (session: SessionDocumentName, update: (before: Uploads) => Uploads) => {
  const { count, problem } = update(uploads.getAll().get(session) ?? { count: 0 });
  uploads.set(session, count > 0 || problem ? { count, problem } : undefined);
};

/** Finds out whether there are uploads to a session, and what went wrong with them. */
export function useUploads(session: SessionDocumentName) {
  const { count = 0, problem } = useSharedStates(uploads).get(session) ?? {};
  return { isUploading: count > 0, problem };
}

/** For once the user gets to know what went wrong. */
export function forgetProblem(session: SessionDocumentName) {
  change(session, ({ count }) => ({ count }));
}

/**
 * Sends what was dropped or picked to a directory in the worktree of a session, by its path as in FileNode. What goes wrong with
 * one of the files does not stop the others.
 */
export async function upload(
  session: SessionDocumentName,
  items: readonly (Dropped | PickedDirectory)[],
  directory: string,
) {
  /** The names of what could not be sent, and why that is for the first one. */
  const failed: string[] = [];
  let reason: string | undefined;
  const fail = (name: string, problem: string) => {
    failed.push(name);
    reason ??= problem;
  };

  change(session, ({ count, problem }) => ({ count: count + 1, problem }));
  const waiting: Upload[] = [];
  // The directories come first, as the server only takes a file for one that is there.
  for (const item of items) {
    const name = `${session}/${directory}${item.name}` as const;
    const isPicked = "content" in item;
    if (!isPicked && !isDirectoryEntry(item)) {
      waiting.push({ name, read: () => toFile(item) });
      continue;
    }
    const content = isPicked ? item.content : await listDirectory(item).catch(() => undefined);
    if (!content) {
      fail(item.name, UNREADABLE);
      continue;
    }
    const added = await addDirectory(name, content.directories);
    if ("problem" in added) fail(item.name, added.problem);
    // The server can have given it another name.
    else {
      for (const { path, file } of content.files) {
        waiting.push({ name: `${added.name}/${path}`, read: () => toFile(file) });
      }
    }
  }

  const queue = waiting.values();
  const sendAll = async () => {
    for (const { name, read } of queue) {
      const file = await read().catch(() => undefined);
      const problem = file ? await uploadFile(name, file) : UNREADABLE;
      if (problem !== undefined) fail(name.replace(/.*\//s, ""), problem);
    }
  };
  await Promise.all(Array.from({ length: MAX_AT_ONCE }, sendAll));

  change(session, ({ count, problem }) => ({
    count: count - 1,
    problem:
      reason === undefined
        ? problem
        : {
            title: `Could not upload ${failed.length === 1 ? failed[0] : `${failed.length} files`}`,
            problem: reason,
          },
  }));
}

const UNREADABLE = "The browser could not read this";
