import type { SessionDocumentName } from "@develop/server/documents";
import { FILE_TEXT } from "@develop/server/file-text";
import type { FileStatus } from "@develop/server/shared-file";
import type { HocuspocusProvider } from "@hocuspocus/provider";
import type { editor } from "modern-monaco/editor-core";
import { Doc } from "yjs";
import { connect } from "../useSharedDocument.ts";
import { bindText } from "./binding.ts";
import { shareCursors } from "./collaborators.ts";
import { findLanguage, type Monaco } from "./monaco.ts";

/** The name of the document of a file, which has its session and its path. */
export type FileName = `${SessionDocumentName}/${string}`;

/** What shows for a file: its text in the editor, or why there is none. */
export type FileState =
  { model: editor.ITextModel; readOnly: boolean; saveError?: string } | { error: string };

/** The files that have a tab, once they have shown in this window. */
const files = new Map<FileName, OpenFile>();
let modelCount = 0;

/** Finds a file that has shown before, with the changes that can be undone and where it was scrolled to. */
export function findFile(monaco: Monaco, name: FileName) {
  const file = files.get(name) ?? new OpenFile(monaco, name);
  files.set(name, file);
  return file;
}

/** Forgets the files of a session other than these, as their tabs are closed. */
export function keepFiles(session: SessionDocumentName, names: readonly FileName[]) {
  for (const [name, file] of files) {
    if (!name.startsWith(`${session}/`) || names.includes(name)) continue;
    files.delete(name);
    file.forget();
  }
}

/**
 * A file that this window has open, with the document that all windows share. It is only connected while it shows, but
 * the document stays, and gets what is new when the file shows again.
 */
export class OpenFile {
  readonly #monaco: Monaco;
  readonly #name: FileName;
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

  constructor(monaco: Monaco, name: FileName) {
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
    const language = findLanguage(path.replace(/.*\//s, ""));
    const model = this.#monaco.editor.createModel(text.toString(), language, uri);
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
