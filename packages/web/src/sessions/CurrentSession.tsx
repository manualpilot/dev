import type { SessionDocumentName, SessionStatus } from "@manualpilot/develop-server/documents";
import type { Files } from "@manualpilot/develop-server/files";
import type { Forward } from "@manualpilot/develop-server/forwards";
import type { TerminalPrograms } from "@manualpilot/develop-server/terminals";
import { createContext, type ReactNode, useContext, useMemo } from "react";
import type { Doc } from "yjs";

/** The session that the page shows. */
interface CurrentSession {
  /** The name of its document. Those of the files in its worktree start with it. */
  name: SessionDocumentName;
  /** What every browser that has the session open shares. */
  doc: Doc;
  /** The files in its worktree, as they are now. They are undefined until the server has sent them. */
  files: Files | undefined;
  /** The paths of the files with text that is not on the disk yet. */
  unsaved: readonly string[];
  /** The ports that it makes public. They are undefined until the server has sent them. */
  forwards: readonly Forward[] | undefined;
  /** What runs in its terminals. It is undefined until the server has sent it. */
  programs: TerminalPrograms | undefined;
  /** The name of the shell that a terminal starts with. It is undefined until the server has sent it. */
  shell: string | undefined;
}

const NONE: readonly string[] = [];

const CurrentSessionContext = createContext<CurrentSession | null>(null);

export function useCurrentSession() {
  const session = useContext(CurrentSessionContext);
  if (!session) throw new Error("useCurrentSession needs a CurrentSessionProvider around it");
  return session;
}

interface CurrentSessionProviderProps {
  name: SessionDocumentName;
  doc: Doc;
  /** What the server has sent about the session. */
  status: Partial<SessionStatus>;
  children: ReactNode;
}

export function CurrentSessionProvider({ name, doc, status, children }: CurrentSessionProviderProps) {
  const { files, unsaved = NONE, forwards, programs, shell } = status;
  const session = useMemo(
    () => ({ name, doc, files, unsaved, forwards, programs, shell }),
    [name, doc, files, unsaved, forwards, programs, shell],
  );
  return <CurrentSessionContext value={session}>{children}</CurrentSessionContext>;
}
