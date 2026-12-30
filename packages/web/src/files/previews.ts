import type { SessionDocumentName } from "@manualpilot/mp-dev-server/documents";
import { SharedStates, useSharedStates } from "../databases/shared-states.ts";
import type { TextDocumentName } from "./open-files.ts";

/** Whether files and buffers show as a preview in this window, once that was picked, also while their tab does not show. */
const previews = new SharedStates<TextDocumentName, boolean>();

export function usePreview(name: TextDocumentName, isOnAtFirst: boolean) {
  return useSharedStates(previews).get(name) ?? isOnAtFirst;
}

export function setPreview(name: TextDocumentName, isOn: boolean) {
  previews.set(name, isOn);
}

/** For a file that has another path now. The old one stays until its tab is gone, so that it does not show as text. */
export function movePreview(name: TextDocumentName, to: TextDocumentName) {
  previews.set(to, previews.getAll().get(name));
}

/** Forgets the previews of a session other than these, as their tabs are closed. */
export function keepPreviews(session: SessionDocumentName, names: readonly TextDocumentName[]) {
  for (const name of previews.getAll().keys()) {
    const isInSession = name.startsWith(`${session}/`) || name.startsWith(`${session}:`);
    if (isInSession && !names.includes(name)) previews.set(name, undefined);
  }
}
