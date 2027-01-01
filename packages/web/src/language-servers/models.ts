import type { editor, Uri } from "modern-monaco/editor-core";
import { api } from "../api.ts";
import { findLanguage } from "../files/languages.ts";
import type { Monaco } from "../files/monaco.ts";
import { toName } from "../files/paths.ts";
import { parseUri, toLabel } from "./places.ts";

/** Something that stays for as long as someone has it. */
interface Reference<T> {
  object: T;
  dispose: () => void;
}

interface LoadedModel {
  model: Promise<editor.ITextModel | undefined>;
  count: number;
}

/** The models of files that are not open, by their addresses. */
const loaded = new Map<string, LoadedModel>();

/**
 * Loads the text of a file into a model that can only be read. It is undefined if that does not work. The model goes once
 * nobody has it anymore.
 */
export function loadModel(monaco: Monaco, uri: Uri): Reference<LoadedModel["model"]> {
  const key = uri.toString();
  const entry = loaded.get(key) ?? { model: createModel(monaco, uri), count: 0 };
  entry.count++;
  loaded.set(key, entry);
  let isDisposed = false;
  const dispose = () => {
    if (isDisposed) return;
    isDisposed = true;
    if (--entry.count > 0) return;
    loaded.delete(key);
    void entry.model.then((model) => model?.dispose());
  };
  return { object: entry.model, dispose };
}

async function createModel(monaco: Monaco, uri: Uri) {
  const place = parseUri(uri);
  const { data } = place ? await api.language.text.post(place) : {};
  if (!data) return;
  // The same file can have been closed and opened again meanwhile.
  monaco.editor.getModel(uri)?.dispose();
  const model = monaco.editor.createModel(data.text, findLanguage(toName(uri.path)), uri);
  model.setEOL(monaco.editor.EndOfLineSequence.LF);
  return model;
}

/**
 * Has the editor load the files that it only shows for a moment, such as next to a list of references. Without this, it
 * only knows those that are open. All editors have the services that the first one starts with, and the package that wraps
 * the editor already uses them when it starts, so this has to come before that.
 */
export function installServices(monaco: Monaco) {
  const openReference = async (uri: Uri): Promise<Reference<{ textEditorModel: editor.ITextModel }>> => {
    const open = loaded.has(uri.toString()) ? null : monaco.editor.getModel(uri);
    if (open) return { object: { textEditorModel: open }, dispose: () => {} };
    const { object, dispose } = loadModel(monaco, uri);
    const model = await object;
    if (model) return { object: { textEditorModel: model }, dispose };
    dispose();
    // It shows nothing then, as the editor would take anything else for a mistake in itself.
    const empty = monaco.editor.createModel("", undefined, uri.with({ fragment: crypto.randomUUID() }));
    return { object: { textEditorModel: empty }, dispose: () => empty.dispose() };
  };
  const services: editor.IEditorOverrideServices = {
    textModelService: {
      createModelReference: openReference,
      registerTextModelContentProvider: () => ({ dispose: () => {} }),
      canHandleResource: (uri: Uri) => parseUri(uri) !== undefined,
    },
    labelService: {
      getUriLabel: toLabel,
      getUriBasenameLabel: ({ path }: Uri) => toName(path),
    },
  };
  // The package leaves out the services for any other kind of editor.
  monaco.editor.createDiffEditor(document.createElement("div"), {}, services).dispose();
}
