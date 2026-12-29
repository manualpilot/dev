import type { SessionDocumentName } from "@manualpilot/mp-dev-server/documents";
import { SharedStates, useSharedStates } from "../databases/shared-states.ts";
import type { TextDocumentName } from "./open-files.ts";

/** The files and buffers that show as a preview in this window, also while their tab shows something else. */
const previews = new SharedStates<TextDocumentName, true>();

export function usePreview(name: TextDocumentName) {
  return useSharedStates(previews).has(name);
}

export function setPreview(name: TextDocumentName, isOn: boolean) {
  previews.set(name, isOn || undefined);
}

/** For a file that has another path now. The old one stays until its tab is gone, so that it does not show as text. */
export function movePreview(name: TextDocumentName, to: TextDocumentName) {
  setPreview(to, previews.getAll().has(name));
}

/** Forgets the previews of a session other than these, as their tabs are closed. */
export function keepPreviews(session: SessionDocumentName, names: readonly TextDocumentName[]) {
  for (const name of previews.getAll().keys()) {
    const isInSession = name.startsWith(`${session}/`) || name.startsWith(`${session}:`);
    if (isInSession && !names.includes(name)) setPreview(name, false);
  }
}
