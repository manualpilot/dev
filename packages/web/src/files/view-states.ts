import { readSessionStorageValue } from "@mantine/hooks";
import type { SessionDocumentName } from "@manualpilot/mp-dev-server/documents";
import type { editor } from "modern-monaco/editor-core";
import { useSyncExternalStore } from "react";
import { SharedStates } from "../databases/shared-states.ts";
import type { TextDocumentName } from "./open-files.ts";
import type { Zoom } from "./zooms.ts";

const KEY = "mp-dev:views";

/** How this window shows a file, a buffer or a query. */
export interface ViewState {
  /** Where the editor is in the text, with what is selected and folded. */
  editor?: editor.ICodeEditorViewState;
  /** Whether it shows as a preview, once that was picked. */
  isPreview?: boolean;
  /** How far the preview or the image is scrolled, in pixels. */
  scroll?: { left: number; top: number };
  /** The part of the preview that a link led to, until the user scrolls from there. */
  anchor?: string;
  /** Only an image has one, once it has shown. */
  zoom?: Zoom;
}

/** Those of everything that has shown in this window and has a tab, also before a reload. */
const states = new SharedStates<TextDocumentName, ViewState>(
  Object.entries(
    readSessionStorageValue<Record<string, ViewState>>({ key: KEY, defaultValue: {} }),
  ) as Iterable<[TextDocumentName, ViewState]>,
);

function setViewState(name: TextDocumentName, state: ViewState | undefined) {
  states.set(name, state);
  try {
    sessionStorage.setItem(KEY, JSON.stringify(Object.fromEntries(states.getAll())));
  } catch {
    // Without it, they are only forgotten with a reload.
  }
}

export function getViewState(name: TextDocumentName): ViewState {
  return states.getAll().get(name) ?? {};
}

/** Reads one part, again when that changes. */
export function useViewState<Part extends keyof ViewState>(name: TextDocumentName, part: Part) {
  return useSyncExternalStore(states.subscribe, () => getViewState(name)[part]);
}

/** Calls back after every change, also of others. Returns a function that stops it. */
export function watchViewStates(onChange: () => void) {
  return states.subscribe(onChange);
}

/** Changes some parts, and leaves the others as they are. */
export function updateViewState(name: TextDocumentName, parts: ViewState) {
  setViewState(name, { ...getViewState(name), ...parts });
}

/** For a file that has another path now. The old one stays until its tab is gone, which shows it until then. */
export function moveViewState(name: TextDocumentName, to: TextDocumentName) {
  setViewState(to, states.getAll().get(name));
}

/** Forgets everything in a session other than these, as their tabs are closed. */
export function keepViewStates(session: SessionDocumentName, names: readonly TextDocumentName[]) {
  for (const name of states.getAll().keys()) {
    const isInSession = name.startsWith(`${session}/`) || name.startsWith(`${session}:`);
    if (isInSession && !names.includes(name)) setViewState(name, undefined);
  }
}
