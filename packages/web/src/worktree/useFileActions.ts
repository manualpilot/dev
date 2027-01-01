import type { SessionDocumentName } from "@manualpilot/mp-dev-server/documents";
import type { Files } from "@manualpilot/mp-dev-server/files";
import { OPEN_DIRECTORIES } from "@manualpilot/mp-dev-server/open-directories";
import { useLayoutEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { copyFile, deleteFile, downloadFile, moveFile, toDownloadUrl } from "../files/open-files.ts";
import { canMoveInto, isInPlace, movePath, putInto, toDirectory, toParent } from "../files/paths.ts";
import { forgetViewStates } from "../files/view-states.ts";
import { useTabAreas } from "../layout/useTabAreas.ts";
import { useCurrentSession } from "../sessions/CurrentSession.tsx";
import { DOWNLOAD_TYPE, describeDownload } from "./downloads.ts";
import type { Dropped } from "./dropped.ts";
import { moveNode, removeNode } from "./file-nodes.ts";
import { type PickedDirectory, pickFiles } from "./picked.ts";
import { upload } from "./uploads.ts";
import { useOpenFile } from "./useOpenFile.ts";

/** What was cut or copied. */
interface Clipboard {
  path: string;
  isCut: boolean;
}

/** By session. They stay when the panel shows another view for a while. */
const clipboards = new Map<SessionDocumentName, Clipboard>();

/**
 * Changes the files in the worktree of the session. A change goes along in the tabs and the open directories, and shows
 * right away in the list of files, which is the one from the server otherwise. The paths are as in FileNode. What
 * changes files returns what went wrong, if anything.
 */
export function useFileActions() {
  const { name: session, doc, files } = useCurrentSession();
  const tabs = useTabAreas();
  // What waits for the server goes on with the tabs and the files as they are by then.
  const latest = useRef({ tabs, files });
  useLayoutEffect(() => {
    latest.current = { tabs, files };
  });

  /** The list with the changes of this window, for as long as the server has not sent another one. */
  const [changed, setChanged] = useState<{ from: Files | undefined; files: Files | undefined }>();
  const change = (update: (files: Files) => Files) => {
    const { files: from } = latest.current;
    setChanged((before) => {
      const current = before && before.from === from ? before.files : from;
      return { from, files: current && update(current) };
    });
  };

  const [clipboard, setShownClipboard] = useState(() => clipboards.get(session));
  const setClipboard = (content: Clipboard | undefined) => {
    if (content) clipboards.set(session, content);
    else clipboards.delete(session);
    setShownClipboard(content);
  };

  const openMap = doc.getMap<boolean>(OPEN_DIRECTORIES);
  const findOpen = (place: string) => [...openMap.keys()].filter((path) => isInPlace(path, place));
  const openDirectory = (path: string) => {
    if (path !== "") openMap.set(path, true);
  };
  /** The server does not take the / at the end of a directory. */
  const toDocumentName = (path: string) => `${session}/${path.replace(/\/$/, "")}` as const;

  /** Gives a file or directory another path. */
  const move = async (from: string, to: string) => {
    const problem = await moveFile(toDocumentName(from), toDocumentName(to));
    if (problem !== undefined) return problem;
    flushSync(() => {
      doc.transact(() => {
        latest.current.tabs.moveFiles(from, to);
        // These can be from another directory that was there before.
        for (const path of findOpen(to)) openMap.delete(path);
        for (const path of findOpen(from)) {
          openMap.delete(path);
          openMap.set(movePath(path, from, to), true);
        }
      });
      const held = clipboards.get(session);
      if (held) setClipboard({ ...held, path: movePath(held.path, from, to) });
      change((list) => moveNode(list, from, to));
    });
    forgetViewStates(toDocumentName(from));
  };

  const moveInto = async (path: string, directory: string) => {
    const problem = await move(path, putInto(path, directory));
    if (problem === undefined) openDirectory(directory);
    return problem;
  };

  const remove = async (place: string) => {
    const problem = await deleteFile(toDocumentName(place));
    if (problem !== undefined) return problem;
    flushSync(() => {
      doc.transact(() => {
        latest.current.tabs.closeFiles(place);
        for (const path of findOpen(place)) openMap.delete(path);
      });
      const held = clipboards.get(session);
      if (held && isInPlace(held.path, place)) setClipboard(undefined);
      change((list) => removeNode(list, place));
    });
    // The editor still tells where it was when its tab closes.
    forgetViewStates(toDocumentName(place));
  };

  /** Finds where the clipboard goes when it is pasted on something, if it can go there. */
  const findPasteDirectory = (path: string) => {
    if (!clipboard) return;
    const { path: source, isCut } = clipboard;
    const directory = toDirectory(path);
    if (isCut) return canMoveInto(source, directory) ? directory : undefined;
    // A copy of a directory that is pasted on that itself goes next to it.
    if (path === source) return toParent(path);
    return isInPlace(directory, source) ? undefined : directory;
  };
  const paste = async (path: string) => {
    const directory = findPasteDirectory(path);
    if (!clipboard || directory === undefined) return;
    if (clipboard.isCut) {
      const problem = await moveInto(clipboard.path, directory);
      if (problem === undefined) setClipboard(undefined);
      return problem;
    }
    const to = toDocumentName(putInto(clipboard.path, directory));
    const problem = await copyFile(toDocumentName(clipboard.path), to);
    if (problem === undefined) openDirectory(directory);
    return problem;
  };

  /** Sends what was dropped or picked to a directory. What goes wrong is in `useUploads`. */
  const uploadInto = (items: readonly (Dropped | PickedDirectory)[], directory: string) => {
    if (items.length === 0) return;
    openDirectory(directory);
    void upload(session, items, directory);
  };

  return {
    /** Undefined until the server has sent the files, and null if it cannot read them. */
    files: changed && changed.from === files ? changed.files : files,
    open: useOpenFile(),
    move,
    moveInto,
    remove,
    uploadInto,
    /** Has the user pick what to upload to a directory: files, or another directory. */
    pickUpload: (directory: string, isForDirectory: boolean) =>
      pickFiles(isForDirectory, (picked) => uploadInto(picked, directory)),
    download: (path: string) => downloadFile(toDocumentName(path)),
    /** Has the browser download what is dragged when it is dropped outside of it, if it can do that. */
    offerDownload: (path: string, dataTransfer: DataTransfer) =>
      dataTransfer.setData(DOWNLOAD_TYPE, describeDownload(path, toDownloadUrl(toDocumentName(path)))),
    clipboard,
    cut: (path: string) => setClipboard({ path, isCut: true }),
    copy: (path: string) => setClipboard({ path, isCut: false }),
    /** Whether `paste` does something. */
    canPaste: (path: string) => findPasteDirectory(path) !== undefined,
    /** Moves or copies what is on the clipboard into a directory, or into the one that a file is in. */
    paste,
  };
}
