import type { SessionDocumentName, SessionStatus } from "@develop/server/documents";
import type { Files } from "@develop/server/files";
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
  const { files, unsaved = NONE } = status;
  const session = useMemo(() => ({ name, doc, files, unsaved }), [name, doc, files, unsaved]);
  return <CurrentSessionContext value={session}>{children}</CurrentSessionContext>;
}
