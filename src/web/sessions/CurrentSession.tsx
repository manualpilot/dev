import type { SessionDocumentName } from "@develop/server/documents";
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
}

const CurrentSessionContext = createContext<CurrentSession | null>(null);

export function useCurrentSession() {
  const session = useContext(CurrentSessionContext);
  if (!session) throw new Error("useCurrentSession needs a CurrentSessionProvider around it");
  return session;
}

interface CurrentSessionProviderProps {
  name: SessionDocumentName;
  doc: Doc;
  /** The last message from the server about the session, which has the files. */
  message: string | undefined;
  children: ReactNode;
}

export function CurrentSessionProvider({ name, doc, message, children }: CurrentSessionProviderProps) {
  const session = useMemo(() => {
    const files: Files | undefined = message === undefined ? undefined : JSON.parse(message);
    return { name, doc, files };
  }, [name, doc, message]);
  return <CurrentSessionContext value={session}>{children}</CurrentSessionContext>;
}
