import { readSessionStorageValue } from "@mantine/hooks";
import type { FileDocumentName, SessionDocumentName } from "@manualpilot/mp-dev-server/documents";
import type { editor } from "modern-monaco/editor-core";
import { useSyncExternalStore } from "react";
import { SharedStates } from "../databases/shared-states.ts";
import type { TextName } from "./open-files.ts";
import type { Zoom } from "./zooms.ts";

const KEY = "mp-dev:views";

/** How many files of a session have a state without a tab, at most. */
const MAX_CLOSED = 200;

/** In milliseconds. Scrolling changes them many times, and this is how long the first one waits for the others. */
const DELAY = 200;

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

/**
 * Those of everything that has shown in this window and has a tab, and of files that had one, also before a reload. The
 * one that changed last is the last.
 */
const states = new SharedStates<TextName, ViewState>(
  Object.entries(
    readSessionStorageValue<Record<string, ViewState>>({ key: KEY, defaultValue: {} }),
  ) as Iterable<[TextName, ViewState]>,
);

let timer: ReturnType<typeof setTimeout> | undefined;

function store() {
  clearTimeout(timer);
  timer = undefined;
  try {
    sessionStorage.setItem(KEY, JSON.stringify(Object.fromEntries(states.getAll())));
  } catch {
    // Without it, they are only forgotten with a reload.
  }
}

/** The page is hidden before it is gone, and nothing can wait from then on. There is none in the unit tests. */
const page = globalThis.document;
page?.addEventListener("visibilitychange", () => timer !== undefined && store());

function setViewState(name: TextName, state: ViewState | undefined) {
  states.set(name, state);
  if (page?.visibilityState === "hidden") store();
  else timer ??= setTimeout(store, DELAY);
}

export function getViewState(name: TextName): ViewState {
  return states.getAll().get(name) ?? {};
}

/** Reads one part, again when that changes. */
export function useViewState<Part extends keyof ViewState>(name: TextName, part: Part) {
  return useSyncExternalStore(states.subscribe, () => getViewState(name)[part]);
}

/** Calls back after every change, also of others. Returns a function that stops it. */
export function watchViewStates(onChange: () => void) {
  return states.subscribe(onChange);
}

/** Changes some parts, and leaves the others as they are. */
export function updateViewState(name: TextName, parts: ViewState) {
  setViewState(name, { ...getViewState(name), ...parts });
}

/**
 * For a file or directory that has another path now, or a buffer that is a file. They take the place of what was there.
 * The old ones stay, as their tabs show them until those are gone. `forgetViewStates` is for after that.
 */
export function moveViewStates(name: TextName, to: FileDocumentName) {
  const moved = findStates(name);
  forgetViewStates(to);
  for (const [oldName, state] of moved) setViewState(`${to}${oldName.slice(name.length)}` as TextName, state);
}

/** For a file or directory that is not there anymore, once its tabs are gone. */
export function forgetViewStates(name: TextName) {
  for (const [oldName] of findStates(name)) setViewState(oldName, undefined);
}

/** Those of a file, or of all files in a directory. */
function findStates(place: TextName) {
  return [...states.getAll()].filter(([name]) => name === place || name.startsWith(`${place}/`));
}

/**
 * Forgets everything in a session other than these, as their tabs are closed. Only the last files stay, for when they
 * open again.
 */
export function keepViewStates(session: SessionDocumentName, names: readonly TextName[]) {
  const closed = [...states.getAll().keys()].filter((name) => !names.includes(name));
  const files = closed.filter((name) => name.startsWith(`${session}/`));
  const others = closed.filter((name) => name.startsWith(`${session}:`));
  for (const name of [...others, ...files.slice(0, -MAX_CLOSED)]) setViewState(name, undefined);
}
