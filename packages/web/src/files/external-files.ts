import type { editor, IRange } from "modern-monaco/editor-core";
import { loadModel } from "../language-servers/models.ts";
import { toUri } from "../language-servers/places.ts";
import type { ExternalName } from "./file-views.ts";
import type { Monaco } from "./monaco.ts";
import type { EditorFile, FileState } from "./open-files.ts";
import { getViewState, updateViewState } from "./view-states.ts";

/**
 * A file outside of the worktree, which something in there led to, such as a definition in a library. Where it is depends
 * on the sandbox, if the session has one. It can only be read, and shows as it was when it was opened.
 */
export class ExternalFile implements EditorFile {
  readonly #monaco: Monaco;
  readonly #name: ExternalName;
  #loaded: ReturnType<typeof loadModel> | undefined;
  #editor: editor.ICodeEditor | undefined;
  #onChange: ((state: FileState) => void) | undefined;
  /** What the editor is going to select, once it is there. */
  #selection: IRange | undefined;

  constructor(monaco: Monaco, name: ExternalName) {
    this.#monaco = monaco;
    this.#name = name;
  }

  /** It has the one that goes with its name. */
  setLanguage() {}

  async show(onChange: (state: FileState) => void) {
    this.#onChange = onChange;
    this.#loaded ??= this.#load();
    const loaded = this.#loaded;
    const model = await loaded.object;
    if (this.#loaded !== loaded) return;
    if (!model) this.forget();
    // It can show something else by now.
    if (this.#onChange !== onChange) return;
    onChange(model ? { model, readOnly: true } : { error: "The server could not read this file" });
  }

  hide() {
    this.#onChange = undefined;
  }

  forget() {
    this.#loaded?.dispose();
    this.#loaded = undefined;
  }

  select(range: IRange) {
    this.#selection = range;
    this.#select();
  }

  focus() {
    this.#editor?.focus();
  }

  save() {}

  async flush() {}

  attach(editor: editor.ICodeEditor) {
    this.#editor = editor;
    editor.restoreViewState(getViewState(this.#name).editor ?? null);
    this.#select();
    return () => {
      const viewState = editor.saveViewState();
      if (viewState) updateViewState(this.#name, { editor: viewState });
      this.#editor = undefined;
    };
  }

  #load() {
    const [session = "", ...rest] = this.#name.split(":external:");
    const file = { external: rest.join(":external:") };
    return loadModel(this.#monaco, toUri(this.#monaco, session as `session-${number}`, file));
  }

  #select() {
    if (!this.#selection || !this.#editor) return;
    this.#editor.setSelection(this.#selection);
    this.#editor.revealRangeInCenter(this.#selection);
    this.#selection = undefined;
  }
}
