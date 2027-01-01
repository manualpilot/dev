import type { SessionDocumentName } from "@manualpilot/mp-dev-server/documents";
import type {
  CompletionEntry,
  FilePlace,
  FileReference,
  SharedEdit,
  SymbolEntry,
} from "@manualpilot/mp-dev-server/language-servers";
import type { CancellationToken, editor, IPosition, IRange, languages, Uri } from "modern-monaco/editor-core";
import { api } from "../api.ts";
import type { Monaco } from "../files/monaco.ts";
import { parseUri, toEditorRange, toTextPosition, toUri } from "./places.ts";

/** The languages that there are servers for, as the editor calls them. */
const LANGUAGES = ["typescript", "tsx", "javascript", "jsx", "python", "rust"];
/** Those with a server that can also format. */
const FORMATTED = LANGUAGES.filter((language) => language !== "python");

/** What the user types to get a list. The server leaves out those that are not for its language. */
const COMPLETION_CHARACTERS = [".", ":", '"', "'", "`", "/", "@", "<", "#", " ", "("];
const SIGNATURE_CHARACTERS = ["(", ",", "<"];

const APPLY_ACTION = "language-server.apply-action";

/** The kinds of completions, in the order of their numbers in the protocol, which start with 1. */
const COMPLETION_KINDS = [
  ...["Text", "Method", "Function", "Constructor", "Field", "Variable", "Class", "Interface", "Module"],
  ...["Property", "Unit", "Value", "Enum", "Keyword", "Snippet", "Color", "File", "Reference", "Folder"],
  ...["EnumMember", "Constant", "Struct", "Event", "Operator", "TypeParameter"],
] as (keyof typeof languages.CompletionItemKind)[];

/** A file that the editor has open, for questions about it. */
export interface QuestionSource {
  /** What the server needs to know about the whole text. */
  describe: () => { name: string; state: string };
  toShared: (position: IPosition) => string;
  /** Finds where a part is now. Returns undefined if it is not there anymore. */
  find: (edit: Pick<SharedEdit, "start" | "end">) => IRange | undefined;
}

/** What an answer has of the API: what the server knows, or what went wrong. */
interface Response<T> {
  data: { answer: T } | null;
  error: { status: unknown; value: unknown } | null;
}

/** Asks the server something, until the editor does not wait for it anymore. Without a token, it always waits. */
async function ask<T>(
  token: CancellationToken | undefined,
  task: (signal: AbortSignal) => Promise<Response<T>>,
) {
  const controller = new AbortController();
  const listener = token?.onCancellationRequested(() => controller.abort());
  try {
    const { data, error } = await task(controller.signal);
    return { answer: data?.answer ?? null, problem: error ? describeError(error) : undefined };
  } catch {
    return { answer: null, problem: undefined };
  } finally {
    listener?.dispose();
  }
}

/** Only some errors have words for the user. */
function describeError({ status, value }: NonNullable<Response<unknown>["error"]>) {
  const { error } = (value ?? {}) as { error?: unknown };
  return status === 409 && typeof error === "string" ? error : "The language server did not answer";
}

/**
 * Teaches the editor what the language servers know. Only files have one, also those outside of the worktree. The
 * functions find the files that are open by their models, and the other way around.
 */
export function registerProviders(
  monaco: Monaco,
  findSource: (model: editor.ITextModel) => QuestionSource | undefined,
  findModel: (session: SessionDocumentName, file: FileReference) => editor.ITextModel | undefined,
) {
  const { CompletionItemInsertTextRule, CompletionItemKind, CompletionItemTag, SymbolTag } = monaco.languages;

  const toFile = (model: editor.ITextModel) => {
    const source = findSource(model);
    if (source) return source.describe();
    const place = parseUri(model.uri);
    return place && "external" in place.file
      ? { session: place.session, external: place.file.external }
      : undefined;
  };
  const toPlace = (model: editor.ITextModel, position: IPosition) => {
    const source = findSource(model);
    if (source) return { ...source.describe(), position: source.toShared(position) };
    const file = toFile(model);
    return file && "external" in file ? { ...file, position: toTextPosition(position) } : undefined;
  };
  const toLocation = (model: editor.ITextModel, { file, range }: FilePlace): languages.Location => {
    const session = parseUri(model.uri)?.session ?? "session-0";
    return {
      uri: findModel(session, file)?.uri ?? toUri(monaco, session, file),
      range: toEditorRange(range),
    };
  };
  /** The edits that an answer has for the text that the user works on. */
  const toTextEdits = (source: QuestionSource, edits: readonly SharedEdit[]) =>
    edits.flatMap((edit) => {
      const range = source.find(edit);
      return range ? [{ range, text: edit.text }] : [];
    });
  const findPlaces = async (
    model: editor.ITextModel,
    position: IPosition,
    kind: "definition" | "typeDefinition" | "implementation" | "references",
    token: CancellationToken,
  ) => {
    const place = toPlace(model, position);
    if (!place) return;
    const { answer } = await ask(token, (signal) =>
      api.language.places.post({ place, kind }, { fetch: { signal } }),
    );
    return answer?.map((found) => toLocation(model, found));
  };

  /** Where the rest of an item is that is in a list now. */
  const details = new WeakMap<
    languages.CompletionItem,
    { list: string; index: number; source: QuestionSource }
  >();
  const toSuggestion = (
    model: editor.ITextModel,
    position: IPosition,
    { label, detail, description, kind, insert = label, before, after = 0, ...item }: CompletionEntry,
  ): languages.CompletionItem => {
    const { startColumn } = model.getWordUntilPosition(position);
    const start = before === undefined ? startColumn : Math.max(position.column - before, 1);
    const line = { startLineNumber: position.lineNumber, endLineNumber: position.lineNumber };
    return {
      label: detail || description ? { label, detail, description } : label,
      kind: CompletionItemKind[COMPLETION_KINDS[(kind ?? 1) - 1] ?? "Text"],
      insertText: insert,
      insertTextRules: item.isSnippet ? CompletionItemInsertTextRule.InsertAsSnippet : undefined,
      sortText: item.sort,
      filterText: item.filter,
      preselect: item.isPreselected,
      tags: item.isDeprecated ? [CompletionItemTag.Deprecated] : undefined,
      range: {
        insert: { ...line, startColumn: start, endColumn: position.column },
        replace: { ...line, startColumn: start, endColumn: position.column + after },
      },
    };
  };
  const toSymbol = ({ range, selection, children, ...symbol }: SymbolEntry): languages.DocumentSymbol => ({
    name: symbol.name,
    detail: symbol.detail,
    // The protocol starts to count these from 1.
    kind: symbol.kind - 1,
    tags: symbol.isDeprecated ? [SymbolTag.Deprecated] : [],
    range: toEditorRange(range),
    selectionRange: toEditorRange(selection),
    children: children.map(toSymbol),
  });
  const format = async (
    model: editor.ITextModel,
    range: IRange | undefined,
    { tabSize, insertSpaces }: languages.FormattingOptions,
    token: CancellationToken,
  ) => {
    const source = findSource(model);
    if (!source) return;
    const shared = range && toSharedRange(source, range);
    const body = { file: source.describe(), range: shared, tabSize, insertSpaces };
    const { answer } = await ask(token, (signal) => api.language.format.post(body, { fetch: { signal } }));
    return answer && toTextEdits(source, answer.edits);
  };

  for (const language of LANGUAGES) {
    monaco.languages.registerHoverProvider(language, {
      provideHover: async (model, position, token) => {
        const place = toPlace(model, position);
        if (!place) return;
        const { answer } = await ask(token, (signal) =>
          api.language.hover.post(place, { fetch: { signal } }),
        );
        if (!answer) return;
        return { contents: [{ value: answer.text }], range: answer.range && toEditorRange(answer.range) };
      },
    });
    monaco.languages.registerDefinitionProvider(language, {
      provideDefinition: (model, position, token) => findPlaces(model, position, "definition", token),
    });
    monaco.languages.registerTypeDefinitionProvider(language, {
      provideTypeDefinition: (model, position, token) => findPlaces(model, position, "typeDefinition", token),
    });
    monaco.languages.registerImplementationProvider(language, {
      provideImplementation: (model, position, token) => findPlaces(model, position, "implementation", token),
    });
    monaco.languages.registerReferenceProvider(language, {
      provideReferences: (model, position, _, token) => findPlaces(model, position, "references", token),
    });
    monaco.languages.registerCompletionItemProvider(language, {
      triggerCharacters: COMPLETION_CHARACTERS,
      provideCompletionItems: async (model, position, { triggerCharacter: trigger }, token) => {
        const source = findSource(model);
        if (!source) return;
        const place = { ...source.describe(), position: source.toShared(position) };
        const { answer } = await ask(token, (signal) =>
          api.language.completions.post({ place, trigger }, { fetch: { signal } }),
        );
        if (!answer) return;
        const { list, isIncomplete, items } = answer;
        return {
          incomplete: isIncomplete,
          suggestions: items.map((item, index) => {
            const suggestion = toSuggestion(model, position, item);
            details.set(suggestion, { list, index, source });
            return suggestion;
          }),
        };
      },
      // The editor cancels this when the list closes, also if it still waits for the import of the item that was picked.
      resolveCompletionItem: async (item) => {
        const known = details.get(item);
        if (!known) return item;
        const { list, index, source } = known;
        const { answer } = await ask(undefined, () => api.language.completion.post({ list, index }));
        if (!answer) return item;
        return {
          ...item,
          detail: answer.detail,
          documentation: answer.documentation === undefined ? undefined : { value: answer.documentation },
          additionalTextEdits: toTextEdits(source, answer.edits),
        };
      },
    });
    monaco.languages.registerSignatureHelpProvider(language, {
      signatureHelpTriggerCharacters: SIGNATURE_CHARACTERS,
      provideSignatureHelp: async (model, position, token) => {
        const place = toPlace(model, position);
        if (!place) return;
        const { answer } = await ask(token, (signal) =>
          api.language.signatures.post(place, { fetch: { signal } }),
        );
        if (!answer) return;
        const toText = (value: string | undefined) => (value === undefined ? undefined : { value });
        const signatures = answer.signatures.map(({ documentation, parameters, ...signature }) => ({
          ...signature,
          documentation: toText(documentation),
          parameters: parameters.map((parameter) => ({
            label: parameter.label,
            documentation: toText(parameter.documentation),
          })),
        }));
        return { value: { ...answer, signatures }, dispose: () => {} };
      },
    });
    monaco.languages.registerDocumentSymbolProvider(language, {
      provideDocumentSymbols: async (model, token) => {
        const file = toFile(model);
        if (!file) return;
        const { answer } = await ask(token, (signal) =>
          api.language.symbols.post(file, { fetch: { signal } }),
        );
        return answer?.map(toSymbol);
      },
    });
    monaco.languages.registerCodeActionProvider(language, {
      provideCodeActions: async (model, range, { only }, token) => {
        const source = findSource(model);
        if (!source) return;
        const body = { file: source.describe(), range: toSharedRange(source, range), only };
        const { answer } = await ask(token, (signal) =>
          api.language.actions.post(body, { fetch: { signal } }),
        );
        if (!answer) return;
        const actions = answer.actions.map(({ title, kind, isPreferred }, index) => ({
          title,
          kind,
          isPreferred,
          command: { id: APPLY_ACTION, title, arguments: [model.uri, answer.list, index] },
        }));
        return { actions, dispose: () => {} };
      },
    });
    monaco.languages.registerRenameProvider(language, {
      resolveRenameLocation: async (model, position, token) => {
        const place = toPlace(model, position);
        const word = model.getWordAtPosition(position);
        const line = position.lineNumber;
        const wordRange = {
          startLineNumber: line,
          startColumn: word?.startColumn ?? position.column,
          endLineNumber: line,
          endColumn: word?.endColumn ?? position.column,
        };
        const { answer, problem } = place
          ? await ask(token, (signal) => api.language.name.post(place, { fetch: { signal } }))
          : { answer: null, problem: "This cannot be renamed" };
        const range = answer?.range ? toEditorRange(answer.range) : wordRange;
        return { range, text: model.getValueInRange(range), rejectReason: problem };
      },
      provideRenameEdits: async (model, position, newName, token) => {
        const source = findSource(model);
        if (!source) return;
        const place = { ...source.describe(), position: source.toShared(position) };
        // The server has changed the other files once this is done.
        const { answer, problem } = await ask(token, (signal) =>
          api.language.rename.post({ place, newName }, { fetch: { signal } }),
        );
        // The editor only tells the console why it did not work.
        if (problem !== undefined) showMessage(monaco, model, problem);
        const edits = answer ? toTextEdits(source, answer.edits) : [];
        return {
          edits: edits.map((textEdit) => ({ resource: model.uri, versionId: undefined, textEdit })),
        };
      },
    });
  }
  for (const language of FORMATTED) {
    monaco.languages.registerDocumentFormattingEditProvider(language, {
      provideDocumentFormattingEdits: (model, options, token) => format(model, undefined, options, token),
    });
    monaco.languages.registerDocumentRangeFormattingEditProvider(language, {
      provideDocumentRangeFormattingEdits: (model, range, options, token) =>
        format(model, range, options, token),
    });
  }

  monaco.editor.registerCommand(APPLY_ACTION, async (_, uri: Uri, list: string, index: number) => {
    const model = monaco.editor.getModel(uri);
    const source = model && findSource(model);
    if (!model || !source) return;
    const { data, error } = await api.language.action.post({ list, index });
    if (error) return showMessage(monaco, model, describeError(error));
    const edits = toTextEdits(source, data.answer?.edits ?? []);
    if (edits.length === 0 || model.isDisposed()) return;
    // As one step, for undo.
    model.pushStackElement();
    model.pushEditOperations([], edits, () => null);
    model.pushStackElement();
  });
}

function toSharedRange(source: QuestionSource, range: IRange) {
  return {
    start: source.toShared({ lineNumber: range.startLineNumber, column: range.startColumn }),
    end: source.toShared({ lineNumber: range.endLineNumber, column: range.endColumn }),
  };
}

/** Shows something next to the cursor for a moment, in the editor that has the model. */
function showMessage(monaco: Monaco, model: editor.ITextModel, message: string) {
  const shown = monaco.editor.getEditors().find((editor) => editor.getModel() === model);
  const position = shown?.getPosition();
  const controller = shown?.getContribution("editor.contrib.messageController") as
    | { showMessage: (message: string, position: IPosition) => void }
    | null
    | undefined;
  if (position) controller?.showMessage(message, position);
}
