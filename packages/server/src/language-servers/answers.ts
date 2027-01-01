import type { Findings } from "./client.ts";
import { isRange, LineIndex } from "./positions.ts";
import type {
  CodeAction,
  Command,
  CompletionItem,
  CompletionList,
  Diagnostic,
  DocumentSymbol,
  Hover,
  Location,
  LocationLink,
  MarkedString,
  MarkupContent,
  Position,
  SignatureHelp,
  SymbolInformation,
  TextEdit,
  WorkspaceEdit,
} from "./protocol.ts";
import type { FollowedText } from "./shared-text.ts";
import type {
  ActionEntry,
  CompletionAnswer,
  CompletionEntry,
  FilePlace,
  FileProblem,
  FileReference,
  HoverAnswer,
  SharedEdit,
  SignatureAnswer,
  SymbolEntry,
} from "./types.ts";

/*
 * Turns what a language server answers into what the windows get. The server can be in a sandbox, with programs that are
 * not to be trusted, so only what is known goes through, and not too much of it.
 */

/** In characters. */
const MAX_MESSAGE_LENGTH = 10_000;
const MAX_DOCUMENTATION_LENGTH = 100_000;
const MAX_NAME_LENGTH = 1000;
const MAX_RELATED = 20;
const MAX_COMPLETIONS = 5000;
const MAX_PLACES = 5000;
const MAX_SYMBOLS = 10_000;
const MAX_ACTIONS = 200;
const MAX_SIGNATURES = 100;

const SNIPPET = 2;
const DEPRECATED = 2;
const UNNECESSARY = 1;
const DEPRECATED_ITEM = 1;

type ToReference = (uri: string) => FileReference | undefined;

/** Returns undefined if it is about a text from too long ago. The server says more about the one now soon. */
export function toFileProblem(
  { range, severity = 1, code, codeDescription, source, message, tags, relatedInformation }: Diagnostic,
  text: FollowedText,
  version: number,
  toReference: ToReference,
): FileProblem | undefined {
  const place = isRange(range) ? text.toSharedRange(range, version) : undefined;
  if (!place) return;
  const related = toList(relatedInformation)
    .slice(0, MAX_RELATED)
    .flatMap(({ location, message }) => {
      const [found] = toPlaces(location, toReference);
      return found ? [{ place: found, message: cut(message, MAX_MESSAGE_LENGTH) }] : [];
    });
  const link = codeDescription?.href;
  return {
    ...place,
    severity,
    message: cut(typeof message === "object" ? message?.value : message, MAX_MESSAGE_LENGTH),
    ...(source !== undefined && { source: cut(source, MAX_NAME_LENGTH) }),
    ...(code !== undefined && code !== null && { code: cut(code, MAX_NAME_LENGTH) }),
    ...(isWebLink(link) && { link }),
    ...(toList(tags).includes(UNNECESSARY) && { isUnnecessary: true as const }),
    ...(toList(tags).includes(DEPRECATED) && { isDeprecated: true as const }),
    ...(related.length > 0 && { related }),
  };
}

export function toHover(hover: Hover | null): HoverAnswer | null {
  const contents = hover?.contents;
  if (!contents) return null;
  const parts = (Array.isArray(contents) ? contents : [contents]).map(toMarkdown).filter(Boolean);
  if (parts.length === 0) return null;
  const range = isRange(hover.range) ? toRange(hover.range) : undefined;
  return { text: toDocumentation(parts.join("\n\n---\n\n")) ?? "", ...(range && { range }) };
}

/** The places that a definition or something like it leads to. */
export function toPlaces(
  answer: Location | (Location | LocationLink)[] | null | undefined,
  toReference: ToReference,
): FilePlace[] {
  return toList(answer && !Array.isArray(answer) ? [answer] : answer)
    .slice(0, MAX_PLACES)
    .flatMap((place) => {
      const [uri, range] =
        "targetUri" in place ? [place.targetUri, place.targetSelectionRange] : [place.uri, place.range];
      const file = toReference(uri);
      return file && isRange(range) ? [{ file, range: toRange(range) }] : [];
    });
}

/** Puts what all items of a list have in common into each of them, as the server wants it back like that. */
export function toCompletionItems(answer: CompletionItem[] | CompletionList | null) {
  if (!answer || Array.isArray(answer)) return { isIncomplete: false, items: toList(answer) };
  const { itemDefaults = {}, isIncomplete } = answer;
  const { editRange, insertTextFormat, data } = itemDefaults;
  const items = toList(answer.items).map((item): CompletionItem => {
    const newText = item.textEditText ?? item.label;
    const textEdit =
      item.textEdit ??
      (editRange && ("insert" in editRange ? { newText, ...editRange } : { newText, range: editRange }));
    return {
      ...(insertTextFormat !== undefined && { insertTextFormat }),
      ...(data !== undefined && { data }),
      ...item,
      ...(textEdit && { textEdit }),
    };
  });
  return { isIncomplete: isIncomplete === true, items };
}

export function toCompletions(
  list: string,
  { isIncomplete, items }: ReturnType<typeof toCompletionItems>,
  position: Position,
): CompletionAnswer {
  return {
    list,
    isIncomplete: isIncomplete || items.length > MAX_COMPLETIONS,
    items: items.slice(0, MAX_COMPLETIONS).map((item) => toCompletion(item, position)),
  };
}

function toCompletion(item: CompletionItem, { line, character }: Position): CompletionEntry {
  const { kind, labelDetails, sortText, filterText, insertTextFormat, textEdit, tags, preselect } = item;
  const label = cut(item.label, MAX_NAME_LENGTH);
  const insert = normalize(textEdit?.newText ?? item.insertText ?? item.label);
  // The editor can only replace what is in the line.
  const [inserted, replaced] = !textEdit
    ? []
    : "insert" in textEdit
      ? [textEdit.insert, textEdit.replace]
      : [textEdit.range, textEdit.range];
  const hasPlace = isRange(inserted) && isRange(replaced) && inserted.start.line === line;
  const after = hasPlace && replaced.end.line === line ? Math.max(replaced.end.character - character, 0) : 0;
  return {
    label,
    ...(labelDetails?.detail && { detail: cut(labelDetails.detail, MAX_NAME_LENGTH) }),
    ...(labelDetails?.description && { description: cut(labelDetails.description, MAX_NAME_LENGTH) }),
    ...(Number.isInteger(kind) && { kind }),
    ...(insert !== label && { insert }),
    ...(insertTextFormat === SNIPPET && { isSnippet: true as const }),
    ...(sortText && sortText !== label && { sort: sortText }),
    ...(filterText && filterText !== label && { filter: filterText }),
    ...(hasPlace && { before: Math.max(character - inserted.start.character, 0), after }),
    ...((item.deprecated || toList(tags).includes(DEPRECATED_ITEM)) && { isDeprecated: true as const }),
    ...(preselect && { isPreselected: true as const }),
  };
}

export function toSignatures(help: SignatureHelp | null): SignatureAnswer | null {
  const signatures = toList(help?.signatures).slice(0, MAX_SIGNATURES);
  if (signatures.length === 0) return null;
  return {
    signatures: signatures.map(({ label, documentation, parameters, activeParameter }) => {
      const text = toDocumentation(documentation);
      return {
        label: cut(label, MAX_MESSAGE_LENGTH),
        ...(text && { documentation: text }),
        parameters: toList(parameters).map((parameter) => {
          const text = toDocumentation(parameter.documentation);
          return { label: parameter.label, ...(text && { documentation: text }) };
        }),
        ...(typeof activeParameter === "number" && { activeParameter }),
      };
    }),
    activeSignature: help?.activeSignature ?? 0,
    activeParameter: help?.activeParameter ?? 0,
  };
}

/** Some servers only have a list, in which each one has the name of what it is in. */
export function toSymbols(answer: (DocumentSymbol | SymbolInformation)[] | null): SymbolEntry[] {
  let count = 0;
  const convert = (symbol: DocumentSymbol | SymbolInformation): SymbolEntry[] => {
    if (++count > MAX_SYMBOLS) return [];
    const range = "location" in symbol ? symbol.location.range : symbol.range;
    const selection = "location" in symbol ? range : symbol.selectionRange;
    if (!isRange(range) || !isRange(selection)) return [];
    const detail = "location" in symbol ? symbol.containerName : symbol.detail;
    return [
      {
        name: cut(symbol.name, MAX_NAME_LENGTH),
        detail: cut(detail ?? "", MAX_NAME_LENGTH),
        kind: symbol.kind,
        ...(toList(symbol.tags).includes(DEPRECATED_ITEM) && { isDeprecated: true as const }),
        range: toRange(range),
        selection: toRange(selection),
        children: "location" in symbol ? [] : toList(symbol.children).flatMap(convert),
      },
    ];
  };
  return toList(answer).flatMap(convert);
}

/** Some of them are only a command. Those that the server says cannot run now are left out. */
export function toActions(answer: (CodeAction | Command)[] | null): CodeAction[] {
  return toList(answer)
    .map((action) =>
      typeof action.command === "string"
        ? { title: action.title, command: action as Command }
        : (action as CodeAction),
    )
    .filter(({ disabled }) => !disabled)
    .slice(0, MAX_ACTIONS);
}

export function toActionEntry({ title, kind, isPreferred }: CodeAction): ActionEntry {
  return {
    title: cut(title, MAX_NAME_LENGTH),
    ...(kind !== undefined && { kind: cut(kind, MAX_NAME_LENGTH) }),
    ...(isPreferred && { isPreferred: true as const }),
  };
}

/** What a server found in a part of a text, as it wants to have it back with a question about that. */
export function findDiagnostics(
  findings: readonly Findings[],
  text: FollowedText,
  { start, end }: { start: number; end: number },
) {
  return findings.flatMap(({ version, items }) =>
    items.filter(({ range }) => {
      const current = isRange(range) && text.toCurrent(range, version);
      if (!current) return false;
      const place = text.lines.toOffsets(current);
      return place.start <= end && place.end >= start;
    }),
  );
}

/** Returns undefined if the text has changed too much since the version that the edits are for. */
export function toSharedEdits(edits: readonly TextEdit[] | null, text: FollowedText, version: number) {
  const shared: SharedEdit[] = [];
  for (const { range, newText } of toList(edits)) {
    const place = isRange(range) ? text.toSharedRange(range, version) : undefined;
    if (!place) return;
    shared.push({ ...place, text: normalize(newText) });
  }
  return shared;
}

/** The changes to a file, by its address. The version is that of the text, if the server knows it. */
export interface FileEdits {
  edits: TextEdit[];
  version: number | undefined;
}

/** Puts together what a server wants to change. Throws if it is more than texts. */
export function toFileEdits(all: readonly WorkspaceEdit[]) {
  const files = new Map<string, FileEdits>();
  const add = (uri: string, edits: TextEdit[], version?: number | null) => {
    const before = files.get(uri);
    const isValid = Array.isArray(edits) && edits.every(({ range }) => isRange(range));
    if (!isValid) throw new Error("The language server wants to change something that is not there");
    files.set(uri, { edits: [...(before?.edits ?? []), ...edits], version: version ?? before?.version });
  };
  for (const { changes, documentChanges } of all) {
    if (!documentChanges) {
      for (const [uri, edits] of Object.entries(changes ?? {})) add(uri, edits);
      continue;
    }
    for (const change of documentChanges) {
      if ("kind" in change) throw new Error("The language server wants to move or delete files");
      add(change.textDocument.uri, change.edits, change.textDocument.version);
    }
  }
  return files;
}

/**
 * Finds the places of edits in a text, which are all for the text before any of them. They come from the end, so that the
 * places of the others stay the same. Throws if two are for the same part.
 */
export function toOffsetEdits(edits: readonly TextEdit[], text: string) {
  const lines = new LineIndex(text);
  const placed = edits.map(({ range, newText }) => ({ ...lines.toOffsets(range), text: normalize(newText) }));
  // Of two in the same place, the first one comes first in the text.
  const ordered = placed.sort((a, b) => a.start - b.start || a.end - b.end).reverse();
  for (const [index, { end }] of ordered.entries()) {
    const next = ordered[index - 1];
    if (next && end > next.start) throw new Error("The language server wants to change the same part twice");
  }
  return ordered;
}

/** What shows as Markdown, in which no image can load. It could take what a sandbox knows to any address. */
export function toDocumentation(content: string | MarkupContent | undefined) {
  if (!content) return;
  const text = typeof content === "string" ? content : toMarkdown(content);
  return removeImages(cut(text, MAX_DOCUMENTATION_LENGTH)) || undefined;
}

/**
 * Every image in Markdown starts with "![", so this puts a character without a width in between. That leaves a link, and
 * does not depend on how the text is read. An image also needs an address after that, which code most often does not have.
 */
export function removeImages(markdown: string) {
  const last = Math.max(...["](", "][", "]:"].map((mark) => markdown.lastIndexOf(mark)));
  return markdown.replace(/!(?=\[)/g, (mark, index: number) => (index < last ? `${mark}\u200B` : mark));
}

function toMarkdown(content: MarkupContent | MarkedString): string {
  if (typeof content === "string") return content;
  if ("language" in content) return toCodeBlock(content.value, content.language);
  return content.kind === "plaintext"
    ? escapeMarkdown(String(content.value ?? ""))
    : String(content.value ?? "");
}

function toCodeBlock(code: string, language: string) {
  // It has to be longer than any in the code.
  const longest = Math.max(2, ...(code.match(/`+/g) ?? []).map(({ length }) => length));
  const fence = "`".repeat(longest + 1);
  return `${fence}${language}\n${code}\n${fence}`;
}

function escapeMarkdown(text: string) {
  return text.replace(/[\\`*_{}[\]()#+\-.!<>|~]/g, "\\$&").replaceAll("\n", "  \n");
}

/** Without what else the server has put there. */
function toRange({ start, end }: { start: Position; end: Position }) {
  return {
    start: { line: start.line, character: start.character },
    end: { line: end.line, character: end.character },
  };
}

function isWebLink(link: unknown): link is string {
  return typeof link === "string" && /^https?:\/\//.test(link);
}

/** The shared text only has these ends of lines. */
function normalize(text: unknown) {
  return String(text ?? "").replace(/\r\n?/g, "\n");
}

export function cut(text: unknown, length: number) {
  const whole = String(text ?? "");
  return whole.length > length ? `${whole.slice(0, length)}…` : whole;
}

function toList<T>(list: readonly T[] | null | undefined): readonly T[] {
  return Array.isArray(list) ? list : [];
}
