import type { Database } from "bun:sqlite";
import type { Hocuspocus } from "@hocuspocus/server";
import { Elysia } from "elysia";
import { type Build, readBuild } from "./build.ts" with { type: "macro" };
import { countWindows, readDocument } from "./documents.ts";
import { FILE_VIEW_PREFIX, TABS } from "./tabs.ts";
import type { openTerminals } from "./terminals.ts";

/** Which build of the server this is, and how much there is on it, in all workspaces together. */
export interface About extends Build {
  workspaces: number;
  worktrees: number;
  /** The sessions that at least one window has open. */
  connectedSessions: number;
  /** The files and terminals that have a tab, also in the sessions that no window has open. */
  openFiles: number;
  openTerminals: number;
  /** The terminals with a program that the shell waits for. */
  busyTerminals: number;
}

const BUILD = readBuild();

/** The API for what the server is and has, under /about. */
export function createAboutApi(
  db: Database,
  documents: Hocuspocus,
  terminals: ReturnType<typeof openTerminals>,
) {
  const count = db.query<{ workspaces: number; worktrees: number }, []>(
    `SELECT (SELECT count(*) FROM workspaces) AS workspaces,
       (SELECT count(DISTINCT worktree) FROM sessions) AS worktrees`,
  );
  const listSessions = db.query<{ id: number; state: Uint8Array | null }, []>(
    "SELECT id, state FROM sessions",
  );

  /** The ids of the views that have a tab in a session. */
  const listTabs = ({ id, state }: { id: number; state: Uint8Array | null }) => [
    ...readDocument(documents, `session-${id}`, state).getMap(TABS).keys(),
  ];

  return new Elysia().get("/about", (): About => {
    const { workspaces, worktrees } = count.get() ?? { workspaces: 0, worktrees: 0 };
    const sessions = listSessions.all();
    const tabs = sessions.flatMap(listTabs);
    return {
      ...BUILD,
      workspaces,
      worktrees,
      connectedSessions: sessions.filter(({ id }) => countWindows(documents, id) > 0).length,
      openFiles: tabs.filter((id) => id.startsWith(FILE_VIEW_PREFIX)).length,
      openTerminals: tabs.filter((id) => id.startsWith("terminal-")).length,
      busyTerminals: terminals.countBusy(),
    };
  });
}
