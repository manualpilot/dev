import type { HocuspocusProvider } from "@hocuspocus/provider";
import type { FileDocumentName, SessionDocumentName } from "@manualpilot/develop-server/documents";
import { FILE_TEXT } from "@manualpilot/develop-server/file-text";
import type { FileStatus } from "@manualpilot/develop-server/shared-file";
import type { editor } from "modern-monaco/editor-core";
import { Doc } from "yjs";
import { api } from "../api.ts";
import { connect } from "../useSharedDocument.ts";
import { bindText } from "./binding.ts";
import { shareCursors } from "./collaborators.ts";
import { findLanguage, type Monaco } from "./monaco.ts";

/** What shows for a file: its text in the editor, or why there is none. */
export type FileState =
  { model: editor.ITextModel; readOnly: boolean; saveError?: string } | { error: string };

/** The files that have a tab, once they have shown in this window. */
const files = new Map<FileDocumentName, OpenFile>();
let modelCount = 0;

/** Finds a file that has shown before, with the changes that can be undone and where it was scrolled to. */
export function findFile(monaco: Monaco, name: FileDocumentName) {
  const file = files.get(name) ?? new OpenFile(monaco, name);
  files.set(name, file);
  return file;
}

/** Forgets the files of a session other than these, as their tabs are closed. */
export function keepFiles(session: SessionDocumentName, names: readonly FileDocumentName[]) {
  for (const [name, file] of files) {
    if (!name.startsWith(`${session}/`) || names.includes(name)) continue;
    files.delete(name);
    file.forget();
  }
}

/** Makes an empty file, and returns whether that worked. */
export async function createFile(name: FileDocumentName) {
  const { error } = await api.files.post({ name });
  return !error;
}

/** Saves a file with all that was typed in this window, and returns whether that worked. */
export async function saveFile(name: FileDocumentName) {
  await files.get(name)?.flush();
  const { error } = await api.files.save.post({ name });
  return !error;
}

/** The files that have shown in this window, from a place that is that of a file or a directory. */
function findFiles(place: FileDocumentName) {
  return [...files].filter(([name]) => name === place || name.startsWith(`${place}/`));
}

function flushFiles(place: FileDocumentName) {
  return Promise.all(findFiles(place).map(([, file]) => file.flush()));
}

/** Gives a file or directory another path in the same worktree. Returns what went wrong, if anything. */
export async function moveFile(name: FileDocumentName, to: FileDocumentName) {
  await flushFiles(name);
  const { error } = await api.files.move.post({ name, to });
  if (error) return error.status === 409 ? error.value.error : "The server could not move this";
  for (const [oldName, file] of findFiles(name)) {
    const newName = `${to}${oldName.slice(name.length)}` as const;
    files.delete(oldName);
    // There can be one from when there was another file in that place.
    files.get(newName)?.forget();
    files.set(newName, file);
    file.move(newName);
  }
}

/**
 * Copies a file or directory to another path in the same worktree, or to one like it if that is taken. Returns what went
 * wrong, if anything.
 */
export async function copyFile(name: FileDocumentName, to: FileDocumentName) {
  await flushFiles(name);
  const { error } = await api.files.copy.post({ name, to });
  if (error) return error.status === 409 ? error.value.error : "The server could not copy this";
}

/** Deletes a file, or a directory with all that is in it. Returns what went wrong, if anything. */
export async function deleteFile(name: FileDocumentName) {
  const { error } = await api.files.delete({ name });
  if (error) return error.status === 409 ? error.value.error : "The server could not delete this";
}

/**
 * A file that this window has open, with the document that all windows share. It is only connected while it shows, but
 * the document stays, and gets what is new when the file shows again.
 */
export class OpenFile {
  readonly #monaco: Monaco;
  #name: FileDocumentName;
  #doc = new Doc();
  #provider: HocuspocusProvider | undefined;
  #status: FileStatus | undefined;
  /** This is there once the document is. */
  #model: editor.ITextModel | undefined;
  #editor: editor.ICodeEditor | undefined;
  /** Where the editor was the last time that it showed the file. */
  #viewState: editor.ICodeEditorViewState | null = null;
  #onChange: ((state: FileState) => void) | undefined;
  #isForgotten = false;

  constructor(monaco: Monaco, name: FileDocumentName) {
    this.#monaco = monaco;
    this.#name = name;
  }

  /** Calls back with what shows now, if that is known, and each time that it is something else. */
  show(onChange: (state: FileState) => void) {
    this.#onChange = onChange;
    this.#provider ??= this.#connect();
    this.#update();
  }

  hide() {
    this.#onChange = undefined;
    this.#finish();
  }

  /** For after it is hidden, when it is not going to show again. */
  forget() {
    this.#isForgotten = true;
    this.#finish();
  }

  /** Has the server save the text right away. */
  save() {
    this.#provider?.sendStateless("save");
  }

  /** Waits until the server has all changes. */
  async flush() {
    const provider = this.#provider;
    if (!provider?.hasUnsyncedChanges) return;
    await new Promise<void>((resolve) => {
      provider.on("unsyncedChanges", () => {
        if (!provider.hasUnsyncedChanges) resolve();
      });
      provider.on("destroy", () => resolve());
    });
  }

  /** For when the file has another path now. It goes on with the same document there, the next time that it shows. */
  move(name: FileDocumentName) {
    this.#name = name;
    this.#provider?.destroy();
    this.#provider = undefined;
    if (this.#model) this.#monaco.editor.setModelLanguage(this.#model, this.#findLanguage());
  }

  #findLanguage() {
    return findLanguage(this.#name.replace(/.*\//s, ""));
  }

  /** Makes an editor the one that shows this file. Returns a function to call before that one is gone. */
  attach(editor: editor.ICodeEditor) {
    this.#editor = editor;
    editor.restoreViewState(this.#viewState);
    const awareness = this.#provider?.awareness;
    const stopSharing =
      awareness && shareCursors(this.#monaco, editor, this.#doc.getText(FILE_TEXT), awareness);
    return () => {
      stopSharing?.();
      this.#viewState = editor.saveViewState();
      this.#editor = undefined;
    };
  }

  #connect() {
    const provider = connect(this.#name, {
      document: this.#doc,
      // The server only takes a document that it knows.
      token: () => this.#status?.id ?? "",
      onAuthenticationFailed: () => this.#startOver(),
      onStateless: ({ payload }) => {
        this.#status = JSON.parse(payload);
        this.#update();
      },
      onSynced: () => {
        this.#model ??= this.#createModel();
        this.#update();
      },
      onUnsyncedChanges: () => this.#finish(),
    });
    return provider;
  }

  #update() {
    if (!this.#status || !this.#onChange) return;
    if ("error" in this.#status) {
      this.#onChange({ error: this.#status.error });
    } else if (this.#model) {
      const { readOnly = false, saveError } = this.#status;
      this.#onChange({ model: this.#model, readOnly, saveError });
    }
  }

  /** Leaves the server once the file does not show, and the server has all changes. */
  #finish() {
    if (this.#onChange || this.#provider?.hasUnsyncedChanges) return;
    this.#provider?.destroy();
    this.#provider = undefined;
    if (!this.#isForgotten) return;
    this.#model?.dispose();
    this.#doc.destroy();
  }

  /** For when the server has another document now, which cannot be put together with this one. */
  #startOver() {
    const isKnown = this.#status !== undefined;
    this.#provider?.destroy();
    this.#provider = undefined;
    this.#model?.dispose();
    this.#model = undefined;
    this.#doc.destroy();
    this.#doc = new Doc();
    this.#status = undefined;
    // Without a document of its own, there is another reason, such as that the session is closed.
    if (this.#onChange && isKnown) this.#provider = this.#connect();
  }

  #createModel() {
    const text = this.#doc.getText(FILE_TEXT);
    const path = `/${this.#name}`;
    // Without a URI, modern-monaco makes one that breaks the editor that shows next. No two can have the same.
    const uri = this.#monaco.Uri.from({ scheme: "file", path, query: String(modelCount++) });
    const model = this.#monaco.editor.createModel(text.toString(), this.#findLanguage(), uri);
    // The places in both texts are only the same with this one, which is not what all systems have.
    model.setEOL(this.#monaco.editor.EndOfLineSequence.LF);
    // In TypeScript, modern-monaco also takes < and > for brackets, and marks those that are not as errors.
    model.updateOptions({
      bracketColorizationOptions: { enabled: false, independentColorPoolPerBracketType: false },
    });
    bindText(this.#monaco, model, text, () => this.#editor);
    return model;
  }
}
