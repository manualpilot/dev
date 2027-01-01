import type { DataSource } from "@manualpilot/mp-dev-server/data-sources";
import type { SessionDocumentName, SessionStatus } from "@manualpilot/mp-dev-server/documents";
import type { FileLanguage } from "@manualpilot/mp-dev-server/file-languages";
import type { Files } from "@manualpilot/mp-dev-server/files";
import type { Forward } from "@manualpilot/mp-dev-server/forwards";
import type { LanguageServerStatus } from "@manualpilot/mp-dev-server/language-servers";
import type { SandboxStatus } from "@manualpilot/mp-dev-server/sandboxes";
import type { TerminalStates } from "@manualpilot/mp-dev-server/terminals";
import { createContext, type ReactNode, useContext, useMemo } from "react";
import type { Doc } from "yjs";

/** The session that the page shows. */
interface CurrentSession {
  /** The name of its document. Those of the files in its worktree start with it. */
  name: SessionDocumentName;
  /** The absolute path of its worktree. It is undefined once the session is closed. */
  worktree: string | undefined;
  /** What every browser that has the session open shares. */
  doc: Doc;
  /** The files in its worktree, as they are now. They are undefined until the server has sent them. */
  files: Files | undefined;
  /** The paths of the files with text that is not on the disk yet. */
  unsaved: readonly string[];
  /** The ports that it makes public. They are undefined until the server has sent them. */
  forwards: readonly Forward[] | undefined;
  /** Its terminals that have started. They are undefined until the server has sent them. */
  terminals: TerminalStates | undefined;
  /** The name of the shell that a terminal starts with. It is undefined until the server has sent it. */
  shell: string | undefined;
  /** The databases of its workspace, which it can query. They are undefined until the server has sent them. */
  dataSources: readonly DataSource[] | undefined;
  /** The languages that were picked for files in its workspace. They are undefined until the server has sent them. */
  languages: readonly FileLanguage[] | undefined;
  /** What there is to know about its sandbox. It is null if it has none, and undefined until the server has sent it. */
  sandbox: SandboxStatus | null | undefined;
  /** The language servers that it has now. They are undefined until the server has sent them. */
  languageServers: readonly LanguageServerStatus[] | undefined;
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
  worktree: string | undefined;
  doc: Doc;
  /** What the server has sent about the session. */
  status: Partial<SessionStatus>;
  children: ReactNode;
}

export function CurrentSessionProvider(props: CurrentSessionProviderProps) {
  const { name, worktree, doc, status, children } = props;
  const { files, unsaved = NONE, forwards, terminals, shell } = status;
  const { dataSources, languages, sandbox, languageServers } = status;
  const session = useMemo(
    () => ({
      name,
      worktree,
      doc,
      files,
      unsaved,
      forwards,
      terminals,
      shell,
      dataSources,
      languages,
      sandbox,
      languageServers,
    }),
    [
      name,
      worktree,
      doc,
      files,
      unsaved,
      forwards,
      terminals,
      shell,
      dataSources,
      languages,
      sandbox,
      languageServers,
    ],
  );
  return <CurrentSessionContext value={session}>{children}</CurrentSessionContext>;
}
