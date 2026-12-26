import type { OpenWorkspace, Workspace } from "@develop/server/workspaces";
import { createContext, type ReactNode, useCallback, useContext, useEffect, useState } from "react";
import { api } from "../api.ts";
import { type ManagerStart, WorkspaceManager } from "./WorkspaceManager.tsx";

interface Workspaces {
  /** The one whose page this is. */
  current: OpenWorkspace;
  /** All of them, the last opened one first. Empty until the server has sent them. */
  list: readonly Workspace[];
  /** Gets the list again, which other windows can change. */
  refresh: () => void;
  /** Opens the modal to manage workspaces. */
  manage: (start: ManagerStart) => void;
}

const WorkspacesContext = createContext<Workspaces | null>(null);

export function useWorkspaces() {
  const workspaces = useContext(WorkspacesContext);
  if (!workspaces) throw new Error("useWorkspaces needs a WorkspacesProvider around it");
  return workspaces;
}

/** Empty at the root path. It never changes: going to another workspace loads the page of that one. */
const NAME_IN_URL = window.location.pathname.slice(1);

/**
 * Opens the workspace in the URL and shows the children in it. Without one, there is only the modal to pick or
 * add one.
 */
export function WorkspacesProvider({ children }: { children: ReactNode }) {
  const [current, setCurrent] = useState<OpenWorkspace>();
  const [openError, setOpenError] = useState<string>();
  const [list, setList] = useState<readonly Workspace[]>();
  const [listFailed, setListFailed] = useState(false);
  // What the modal started with stays the same while it fades out.
  const [manager, setManager] = useState<{ opened: boolean; start: ManagerStart }>({
    opened: false,
    start: "list",
  });

  const refresh = useCallback(async () => {
    const { data } = await api.workspaces.get();
    if (data) setList(data);
    setListFailed(!data);
  }, []);

  useEffect(() => {
    const open = async () => {
      if (NAME_IN_URL) {
        const { data, error } = await api.workspaces({ name: NAME_IN_URL }).open.post();
        if (data) {
          document.title = `${data.name} - Develop`;
          setCurrent(data);
        } else {
          setOpenError(
            error.status === 404
              ? `There is no workspace at /${NAME_IN_URL}`
              : `The server could not open the workspace at /${NAME_IN_URL}`,
          );
        }
      }
      // Only now, as opening a workspace changes the order.
      await refresh();
    };
    open();
  }, [refresh]);

  if (NAME_IN_URL && !current && !openError) return null;

  const managerProps = { list, listFailed, refresh };
  if (!current) return <WorkspaceManager {...managerProps} opened start="list" notice={openError} />;

  return (
    <WorkspacesContext
      value={{
        current,
        list: list ?? [],
        refresh,
        manage: (start) => setManager({ opened: true, start }),
      }}
    >
      {children}
      <WorkspaceManager
        {...managerProps}
        {...manager}
        currentName={current.name}
        onClose={() => setManager({ ...manager, opened: false })}
      />
    </WorkspacesContext>
  );
}
