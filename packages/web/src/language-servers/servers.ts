import type { FileDocumentName } from "@manualpilot/mp-dev-server/documents";
import type { LanguageServerId, LanguageServerStatus } from "@manualpilot/mp-dev-server/language-servers";
import { api } from "../api.ts";
import { SharedStates, useSharedStates } from "../databases/shared-states.ts";
import { useCurrentSession } from "../sessions/CurrentSession.tsx";

/** The language server that each file has, for those that are open. */
const fileServers = new SharedStates<FileDocumentName, LanguageServerId>();

export function setFileServer(name: FileDocumentName, server: LanguageServerId | null) {
  if ((fileServers.getAll().get(name) ?? null) !== server) fileServers.set(name, server ?? undefined);
}

/** Finds how it goes with the language server that a file has, if it has one. */
function useFileServer(name: FileDocumentName): LanguageServerStatus | undefined {
  const id = useSharedStates(fileServers).get(name);
  return useCurrentSession().languageServers?.find((server) => server.id === id);
}

/** Starts a server of a session again. */
export async function restartServer(session: string, server: LanguageServerId) {
  await api.language.restart.post({ session, server });
}

/** Whether the notice of a server shows in this window, by its session and its id, once the user has opened or closed it. */
const notices = new SharedStates<string, boolean>();

/**
 * Finds what there is to tell about the language server of a file, which is why it failed, or what is missing for it. The
 * user has to do something about the latter, so that shows by itself.
 */
export function useServerNotice(name: FileDocumentName) {
  const server = useFileServer(name);
  const { name: session } = useCurrentSession();
  const key = `${session}/${server?.id}`;
  const isPicked = useSharedStates(notices).get(key);
  if (!server || (server.state !== "failed" && !server.missing)) return;
  const isOpen = isPicked ?? server.missing !== undefined;
  return { server, session, isOpen, setOpen: (isOpen: boolean) => notices.set(key, isOpen) };
}
