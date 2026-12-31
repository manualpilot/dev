import { useLocalStorage, useSessionStorage } from "@mantine/hooks";
import type { BranchRejection } from "@manualpilot/mp-dev-server/git";
import type { CloseObstacles, NewSession, Session, Sessions } from "@manualpilot/mp-dev-server/sessions";
import { useRef, useState } from "react";
import { flushSync } from "react-dom";
import { api, WINDOW_ID } from "../api.ts";
import { leaveWorkspace } from "../workspaces/leave.ts";
import { useWorkspaces } from "../workspaces/WorkspacesProvider.tsx";

/** Why a session did not close: something stands in the way, or something went wrong. */
export type CloseProblem = CloseObstacles | { error: string };

/** Keeps the sessions of the workspace, and which of them this window shows. */
export function useSessions() {
  const workspace = useWorkspaces().current;
  const sessionsApi = api.workspaces({ name: workspace.name }).sessions;
  const [list, setList] = useState<Sessions>(workspace.sessions);

  // A window stays on its session after a reload. A new one starts with the session that was last picked in any.
  const storage = {
    key: `mp-dev:session:${workspace.name}`,
    getInitialValueInEffect: false,
    sync: false,
  };
  const [lastId, setLastId] = useLocalStorage({ ...storage, defaultValue: 0 });
  const [currentId, setCurrentId] = useSessionStorage({ ...storage, defaultValue: lastId });
  // If that session is closed, the next one takes over, or else the one before. The ids go up along the list.
  const current = list.find(({ id }) => id >= currentId) ?? list.at(-1) ?? list[0];

  const select = (id: number) => {
    setCurrentId(id);
    setLastId(id);
  };

  const versionRef = useRef(0);
  /** Gets the list again, for when the server says that it has changed. */
  const refresh = async () => {
    const version = ++versionRef.current;
    const { data, error } = await sessionsApi.get();
    // Only the answer to the last request counts, as the others may be from before a change.
    if (version !== versionRef.current) return;
    if (data) setList(data);
    // Another window has closed the last one, or deleted the workspace.
    else if (error?.status === 404) leaveWorkspace();
  };
  /** Makes a change of this window right away. */
  const change = (update: (list: Sessions) => Sessions) => {
    setList(update);
    refresh();
  };

  /** Adds a session and goes to it. Returns what went wrong, if anything. */
  const add = async (session: NewSession): Promise<BranchRejection | undefined> => {
    const { data, error } = await sessionsApi.post(session);
    if (error) {
      return error.status === 400 || error.status === 409
        ? error.value
        : { error: "The server could not add the session" };
    }
    change((list) => (list.some(({ id }) => id === data.id) ? list : [...list, data]));
    select(data.id);
  };

  /** Gives a session another name. Returns whether that worked. */
  const rename = async (id: number, name: string) => {
    const { data } = await sessionsApi({ id }).patch({ name });
    if (!data) return false;
    const update = (session: Session) => (session.id === id ? data : session);
    change(([first, ...others]) => [update(first), ...others.map(update)]);
    return true;
  };

  /**
   * Closes a session for good, and the workspace along with the last one. While others have it open, or something would
   * be lost, that takes `force`. Returns what went wrong, if anything.
   */
  const close = async (id: number, force: boolean): Promise<CloseProblem | undefined> => {
    const { data, error } = await sessionsApi({ id }).delete(null, { query: { window: WINDOW_ID, force } });
    if (error) {
      return error.status === 409 ? error.value : { error: "The server could not close the session" };
    }
    const [first, ...others] = data;
    if (!first) return void leaveWorkspace();
    flushSync(() => change(() => [first, ...others]));
  };

  return { list, current, refresh, select, add, rename, close };
}
