import type { SessionDocumentName } from "@manualpilot/mp-dev-server/documents";
import { OPEN_DIRECTORIES } from "@manualpilot/mp-dev-server/open-directories";
import { useEffect } from "react";
import { flushSync } from "react-dom";
import { SharedStates, useSharedStates } from "../databases/shared-states.ts";
import { toDirectory, toParent } from "../files/paths.ts";
import { useLatestTabAreas } from "../layout/useTabAreas.ts";
import { useCurrentSession } from "../sessions/CurrentSession.tsx";
import { mayShow } from "./file-nodes.ts";

/** The id of the view that shows the files in the worktree. */
export const WORKTREE_VIEW = "worktree";

/** The files and directories that are going to have the focus in the worktree of a session, once they show there. */
const revealed = new SharedStates<SessionDocumentName, string>();

/**
 * Returns a function that shows a file or directory in the worktree, by its path as in FileNode. A directory opens, and so
 * does the panel that has the worktree.
 */
export function useReveal() {
  const { name: session, doc } = useCurrentSession();
  const latestTabs = useLatestTabAreas();
  return (path: string) => {
    const openMap = doc.getMap<boolean>(OPEN_DIRECTORIES);
    flushSync(() =>
      doc.transact(() => {
        for (let place = toDirectory(path); place !== ""; place = toParent(place)) openMap.set(place, true);
        latestTabs.current.showIcon(WORKTREE_VIEW);
      }),
    );
    revealed.set(session, path);
  };
}

/** Calls back with the path of the file or directory that should show, until that returns whether it does. */
export function useRevealed(focus: (path: string) => boolean) {
  const { name: session, files } = useCurrentSession();
  const path = useSharedStates(revealed).get(session);
  // The server sends what is in a directory a bit after it was opened, so this looks again each time. What is gone does
  // not take the focus when it comes back later.
  useEffect(() => {
    if (path !== undefined && (focus(path) || !mayShow(files, path))) revealed.set(session, undefined);
  });
}
