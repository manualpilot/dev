import type { HocuspocusProvider } from "@hocuspocus/provider";
import type {
  BufferDocumentName,
  FileDocumentName,
  QueryDocumentName,
  SessionDocumentName,
} from "@manualpilot/mp-dev-server/documents";
import { FILE_TEXT, FILLED_IN } from "@manualpilot/mp-dev-server/file-text";
import type { FileProblem } from "@manualpilot/mp-dev-server/language-servers";
import type { FileMessage, FileStatus } from "@manualpilot/mp-dev-server/shared-file";
import type { editor, IRange } from "modern-monaco/editor-core";
import { Doc } from "yjs";
import { api } from "../api.ts";
import { markProblems } from "../language-servers/problems.ts";
import type { QuestionSource } from "../language-servers/providers.ts";
import { setFileServer } from "../language-servers/servers.ts";
import { encodeState, findRange, toSharedPosition } from "../language-servers/shared-places.ts";
import { connect } from "../useSharedDocument.ts";
import { bindText } from "./binding.ts";
import { shareCursors } from "./collaborators.ts";
import { ExternalFile } from "./external-files.ts";
import type { ExternalName } from "./file-views.ts";
import { hasViewFocus } from "./focus.ts";
import { PLAIN_TEXT } from "./languages.ts";
import { markLineChanges } from "./line-changes.ts";
import type { Monaco } from "./monaco.ts";
import { getViewState, keepViewStates, moveViewStates, updateViewState } from "./view-states.ts";

/** What shows for a file: its text in the editor, or why there is none. */
export type FileState =
  { model: editor.ITextModel; readOnly: boolean; saveError?: string } | { error: string };

/** The document of something that the editor can show. */
export type TextDocumentName = FileDocumentName | BufferDocumentName | QueryDocumentName;

/** The same, and a file outside of the worktree, which has no document. */
export type TextName = TextDocumentName | ExternalName;

/** What a tab with an editor needs. */
export interface EditorFile {
  setLanguage: (language: string) => void;
  /** Calls back with what shows now, if that is known, and each time that it is something else. */
  show: (onChange: (state: FileState) => void) => void;
  hide: () => void;
  /** For after it is hidden, when it is not going to show again. */
  forget: () => void;
  /** Makes an editor the one that shows this file. Returns a function to call before that one is gone. */
  attach: (editor: editor.ICodeEditor) => () => void;
  /** Selects a part of the text, and scrolls to it. If it does not show yet, that waits for it. */
  select: (range: IRange) => void;
  /** Puts the focus in the editor. If that is going to select something, it gets the focus after that. */
  focus: () => void;
  /** Has the server save the text right away, if it can be saved. */
  save: () => void;
  /** Waits until the server has all changes. */
  flush: () => Promise<void>;
}

/** The files, buffers and queries that have a tab, once they have shown in this window. */
const files = new Map<TextName, OpenFile | ExternalFile>();
let modelCount = 0;

/**
 * Finds a file, buffer or query that has shown before, with what can be undone. A new one is plain text until it gets
 * another language.
 */
export function findFile(monaco: Monaco, name: TextDocumentName): OpenFile;
export function findFile(monaco: Monaco, name: TextName): EditorFile;
export function findFile(monaco: Monaco, name: TextName) {
  const file =
    files.get(name) ?? (isExternal(name) ? new ExternalFile(monaco, name) : new OpenFile(monaco, name));
  files.set(name, file);
  return file;
}

function isExternal(name: TextName): name is ExternalName {
  return /^session-\d+:external:/.test(name);
}

/** Finds the model of a file that is open. Its address can be one from before the file moved. */
export function findOpenModel(name: FileDocumentName) {
  const file = files.get(name);
  return file instanceof OpenFile ? file.model : undefined;
}

/** Finds the file, buffer or query that is open with a model of the editor. */
export function findFileByModel(model: editor.ITextModel) {
  return [...files.values()].find(
    (file): file is OpenFile => file instanceof OpenFile && file.model === model,
  );
}

/** Forgets the files, buffers and queries of a session other than these, as their tabs are closed. */
export function keepFiles(session: SessionDocumentName, names: readonly TextName[]) {
  keepViewStates(session, names);
  for (const [name, file] of files) {
    const isInSession = name.startsWith(`${session}/`) || name.startsWith(`${session}:`);
    if (!isInSession || names.includes(name)) continue;
    files.delete(name);
    file.forget();
  }
}

/** Saves a file with all that was typed in this window, and returns whether that worked. */
export async function saveFile(name: FileDocumentName) {
  await files.get(name)?.flush();
  const { error } = await api.files.save.post({ name });
  return !error;
}

/**
 * Saves a buffer to a new file, with all that was typed in this window. The file goes on with its document. Returns what
 * went wrong, if anything.
 */
export async function saveBuffer(name: BufferDocumentName, to: FileDocumentName) {
  const file = files.get(name);
  await file?.flush();
  const { error } = await api.buffers.save.post({ name, to });
  if (error) return error.status === 409 ? error.value.error : "The server could not save this buffer";
  moveViewStates(name, to);
  if (file instanceof OpenFile) relocate(file, name, to);
}

/** Finds out whether a buffer has no text, also from other windows. It does not count as empty if that is not known. */
export async function isBufferEmpty(name: BufferDocumentName) {
  await files.get(name)?.flush();
  const { data } = await api.buffers.empty.get({ query: { name } });
  return data?.isEmpty ?? false;
}

/** Finds out whether someone wrote a query, also in another window. It counts as written if that is not known. */
export async function isQueryWritten(name: QueryDocumentName) {
  await files.get(name)?.flush();
  const { data } = await api.queries.written.get({ query: { name } });
  return data?.isWritten ?? true;
}

/** Puts a file or buffer in the place of what this window has there, which can be from before. */
function relocate(file: OpenFile, name: TextDocumentName, to: FileDocumentName) {
  files.delete(name);
  files.get(to)?.forget();
  files.set(to, file);
  file.move(to);
}

/** The files that have shown in this window, from a place that is that of a file or a directory. */
function findFiles(place: FileDocumentName) {
  return [...files].flatMap(([name, file]) =>
    file instanceof OpenFile && (name === place || name.startsWith(`${place}/`))
      ? [[file.name, file] as const]
      : [],
  );
}

function flushFiles(place: FileDocumentName) {
  return Promise.all(findFiles(place).map(([, file]) => file.flush()));
}

/** Gives a file or directory another path in the same worktree. Returns what went wrong, if anything. */
export async function moveFile(name: FileDocumentName, to: FileDocumentName) {
  await flushFiles(name);
  const { error } = await api.files.move.post({ name, to });
  if (error) return error.status === 409 ? error.value.error : "The server could not move this";
  moveViewStates(name, to);
  for (const [oldName, file] of findFiles(name)) {
    relocate(file, oldName, `${to}${oldName.slice(name.length)}`);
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
 * Sends a file to a place in the worktree, or to one like it if that is taken. Returns what went wrong, if anything.
 */
export async function uploadFile(name: FileDocumentName, file: File) {
  const query = { name, size: file.size };
  // As the body of the request itself, the browser reads it bit by bit.
  const { error } = await api.files.upload.post(undefined, { query, fetch: { body: file } });
  if (error) return error.status === 409 ? error.value.error : "The server could not save this";
}

/**
 * Makes a new directory in the worktree, or one with a name like it if that is taken, and others inside. Those have paths
 * from there, and come after the ones that they are in. Returns the name that it has, or what went wrong.
 */
export async function addDirectory(
  name: FileDocumentName,
  inside: string[],
): Promise<{ name: FileDocumentName } | { problem: string }> {
  const { data, error } = await api.files.directory.post({ name, inside });
  if (data) return { name: data.name };
  return { problem: error.status === 409 ? error.value.error : "The server could not save this" };
}

/** Where the browser can download a file from, or an archive of a directory. */
export function toDownloadUrl(name: FileDocumentName) {
  const query = new URLSearchParams({ name });
  return `${window.location.origin}/api/files/download?${query}`;
}

/**
 * Has the browser download a file, or an archive of a directory, with all that was typed in this window. Returns what went
 * wrong before that, if anything.
 */
export async function downloadFile(name: FileDocumentName) {
  await flushFiles(name);
  const { data, error } = await api.files["download-error"].get({ query: { name } });
  if (error) return "The server could not read this";
  if (data.error !== null) return data.error;
  const link = document.createElement("a");
  link.href = toDownloadUrl(name);
  // Without this, an error would take the place of the page. The server has the name of the file.
  link.download = "";
  link.click();
}

/** Reads an image in the worktree as a data URI. Returns undefined if that did not work. */
export async function readImage(name: FileDocumentName) {
  const { data } = await api.files.image.get({ query: { name } });
  return data?.uri;
}

/** Picks the language of a file for all sessions of the workspace. Null is for the one that goes with its name. */
export async function saveFileLanguage(name: FileDocumentName, language: string | null) {
  await api["file-languages"].put({ name, language });
}

/**
 * A file, buffer or query that this window has open, with the document that all windows share. It is only connected while
 * it shows, but the document stays, and gets what is new when the file shows again.
 */
export class OpenFile implements EditorFile {
  readonly #monaco: Monaco;
  #name: TextDocumentName;
  #language = PLAIN_TEXT;
  #doc = new Doc();
  #provider: HocuspocusProvider | undefined;
  #status: FileStatus | undefined;
  /** The text in the last commit, or null if that does not have the file. */
  #committed: string | null = null;
  /** What its language server has found. */
  #problems: readonly FileProblem[] = [];
  /** This is there once the document is. */
  #model: editor.ITextModel | undefined;
  #lineMarks: ReturnType<typeof markLineChanges> | undefined;
  #editor: editor.ICodeEditor | undefined;
  #onChange: ((state: FileState) => void) | undefined;
  /** What the whole text is going to be, once it is there. */
  #replacement: string | undefined;
  /** What the editor is going to select, once it is there. */
  #selection: IRange | undefined;
  #isForgotten = false;

  constructor(monaco: Monaco, name: TextDocumentName) {
    this.#monaco = monaco;
    this.#name = name;
  }

  get name() {
    return this.#name;
  }

  /** What the editor shows, once it is there. */
  get model() {
    return this.#model;
  }

  /** What it takes to ask its language server something. Only a file in the worktree has one. */
  toSource(): QuestionSource | undefined {
    const [model, text] = [this.#model, this.#doc.getText(FILE_TEXT)];
    if (!model || !isFile(this.#name)) return;
    return {
      describe: () => ({ name: this.#name, state: encodeState(text) }),
      toShared: (position) => toSharedPosition(text, model.getOffsetAt(position)),
      find: (edit) => (model.isDisposed() ? undefined : findRange(model, text, edit)),
    };
  }

  /** The session and the path that it has now, if it is a file in the worktree. */
  toPlace() {
    if (!isFile(this.#name)) return;
    const index = this.#name.indexOf("/");
    const session = this.#name.slice(0, index) as SessionDocumentName;
    return { session, file: { path: this.#name.slice(index + 1) } };
  }

  setLanguage(language: string) {
    this.#language = language;
    if (this.#model) this.#monaco.editor.setModelLanguage(this.#model, language);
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

  /**
   * Fills in another text in the place of the whole one, which can be undone. If it does not show yet, that waits for it.
   */
  replaceText(text: string) {
    this.#replacement = text;
    this.#replace();
  }

  /** Selects a part of the text, and scrolls to it. If it does not show yet, that waits for it. */
  select(range: IRange) {
    this.#selection = range;
    this.#select();
  }

  /** Until the selection is there, the user would type in another place. */
  focus() {
    if (!this.#selection) this.#editor?.focus();
  }

  /** Has the server save the text right away. That does nothing for a buffer or a query. */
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

  /**
   * For when the file has another path now, or the buffer is a file. It goes on with the same document there, the next
   * time that it shows.
   */
  move(name: FileDocumentName) {
    this.#name = name;
    this.#provider?.destroy();
    this.#provider = undefined;
  }

  /** Makes an editor the one that shows this file. Returns a function to call before that one is gone. */
  attach(editor: editor.ICodeEditor) {
    this.#editor = editor;
    editor.restoreViewState(getViewState(this.#name).editor ?? null);
    this.#select();
    const awareness = this.#provider?.awareness;
    const stopSharing =
      awareness && shareCursors(this.#monaco, editor, this.#doc.getText(FILE_TEXT), awareness);
    const blurListener = editor.onDidBlurEditorWidget(() => this.save());
    // The last thing that the page gets to know before it is gone, as with a reload.
    const handleVisibility = () => this.#rememberView();
    document.addEventListener("visibilitychange", handleVisibility);
    return () => {
      document.removeEventListener("visibilitychange", handleVisibility);
      blurListener.dispose();
      stopSharing?.();
      this.#rememberView();
      this.#editor = undefined;
    };
  }

  /** Keeps where the editor is, for the next time that it shows the file. */
  #rememberView() {
    const viewState = this.#editor?.saveViewState();
    if (viewState) updateViewState(this.#name, { editor: viewState });
  }

  #connect() {
    const provider = connect(this.#name, {
      document: this.#doc,
      // The server only takes a document that it knows.
      token: () => this.#status?.id ?? "",
      onAuthenticationFailed: () => this.#startOver(),
      onStateless: ({ payload }) => {
        const message: FileMessage = JSON.parse(payload);
        if ("committed" in message) {
          this.#committed = message.committed;
          this.#lineMarks?.compareWith(this.#committed);
          return;
        }
        if ("problems" in message) {
          this.#problems = message.problems;
          this.#markProblems();
          if (isFile(this.#name)) setFileServer(this.#name, message.languageServer);
          return;
        }
        this.#status = message;
        this.#update();
      },
      onSynced: () => {
        this.#model ??= this.#createModel();
        this.#markProblems();
        this.#replace();
        this.#select();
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

  /** They are for the text that the server has, and can come before that. */
  #markProblems() {
    const session = this.toPlace()?.session;
    if (!this.#model || !session || !this.#provider?.isSynced) return;
    markProblems(this.#monaco, this.#model, this.#doc.getText(FILE_TEXT), session, this.#problems);
  }

  /** Until the text is the one that the server has, there can be more in it from other windows. */
  #replace() {
    const [model, text] = [this.#model, this.#replacement];
    if (text === undefined || !model || !this.#provider?.isSynced) return;
    this.#replacement = undefined;
    this.#doc.getMap(FILLED_IN).set(FILE_TEXT, text);
    if (text !== model.getValue()) model.applyEdits([{ range: model.getFullModelRange(), text }]);
  }

  /** Until the text is the one that the server has, the place can be another one. */
  #select() {
    const [editor, range] = [this.#editor, this.#selection];
    if (!range || !editor || !this.#provider?.isSynced) return;
    this.#selection = undefined;
    editor.setSelection(range);
    editor.revealRangeInCenter(range);
    if (hasViewFocus(editor.getContainerDomNode())) editor.focus();
  }

  /** Leaves the server once the file does not show, and the server has all changes. */
  #finish() {
    if (this.#onChange || this.#provider?.hasUnsyncedChanges) return;
    this.#provider?.destroy();
    this.#provider = undefined;
    if (!this.#isForgotten) return;
    this.#model?.dispose();
    this.#doc.destroy();
    if (isFile(this.#name)) setFileServer(this.#name, null);
  }

  /** For when the server has another document now, which cannot be put together with this one. */
  #startOver() {
    const isKnown = this.#status !== undefined;
    this.#provider?.destroy();
    this.#provider = undefined;
    // Without its text, the editor does not know that anymore.
    this.#rememberView();
    this.#model?.dispose();
    this.#model = undefined;
    this.#doc.destroy();
    this.#doc = new Doc();
    this.#status = undefined;
    this.#problems = [];
    // Without a document of its own, there is another reason, such as that the session is closed.
    if (this.#onChange && isKnown) this.#provider = this.#connect();
  }

  #createModel() {
    const text = this.#doc.getText(FILE_TEXT);
    const path = `/${this.#name}`;
    // Without a URI, modern-monaco makes one that breaks the editor that shows next. No two can have the same.
    const uri = this.#monaco.Uri.from({ scheme: "file", path, query: String(modelCount++) });
    const model = this.#monaco.editor.createModel(text.toString(), this.#language, uri);
    // The places in both texts are only the same with this one, which is not what all systems have.
    model.setEOL(this.#monaco.editor.EndOfLineSequence.LF);
    // In TypeScript, modern-monaco also takes < and > for brackets, and marks those that are not as errors.
    model.updateOptions({
      bracketColorizationOptions: { enabled: false, independentColorPoolPerBracketType: false },
    });
    bindText(this.#monaco, model, text, () => this.#editor);
    this.#lineMarks = markLineChanges(this.#monaco, model);
    this.#lineMarks.compareWith(this.#committed);
    return model;
  }
}

/** Whether a text is that of a file, and not that of a buffer or a query. */
function isFile(name: TextDocumentName): name is FileDocumentName {
  return /^session-\d+\//.test(name);
}
