/*
 * The parts of the Language Server Protocol that are in use here. The answers come from a program that can be in a
 * sandbox, so anything can be missing or be something else.
 * https://microsoft.github.io/language-server-protocol/specifications/lsp/3.18/specification/
 */

/** Both are counted from 0, and the characters are those of UTF-16. */
export interface Position {
  line: number;
  character: number;
}

export interface Range {
  start: Position;
  end: Position;
}

export interface Location {
  uri: string;
  range: Range;
}

export interface LocationLink {
  targetUri: string;
  targetRange: Range;
  targetSelectionRange: Range;
  originSelectionRange?: Range;
}

export interface TextEdit {
  range: Range;
  newText: string;
}

/** Without a range, the text is the whole one. */
export interface ContentChange {
  range?: Range;
  text: string;
}

export interface WorkspaceEdit {
  changes?: Record<string, TextEdit[]>;
  documentChanges?: (
    | { textDocument: { uri: string; version: number | null }; edits: TextEdit[] }
    | { kind: string }
  )[];
}

export interface Diagnostic {
  range: Range;
  /** From 1 for an error to 4 for a hint. */
  severity?: number;
  code?: number | string;
  codeDescription?: { href: string };
  source?: string;
  message: string | MarkupContent;
  /** 1 for what is not needed, and 2 for what is deprecated. */
  tags?: number[];
  relatedInformation?: { location: Location; message: string }[];
}

export type DocumentDiagnosticReport =
  { kind: "full"; resultId?: string; items: Diagnostic[] } | { kind: "unchanged"; resultId: string };

export interface MarkupContent {
  kind: "plaintext" | "markdown";
  value: string;
}

export type MarkedString = string | { language: string; value: string };

export interface Hover {
  contents: MarkupContent | MarkedString | MarkedString[];
  range?: Range;
}

export interface CompletionItem {
  label: string;
  labelDetails?: { detail?: string; description?: string };
  kind?: number;
  tags?: number[];
  detail?: string;
  documentation?: string | MarkupContent;
  deprecated?: boolean;
  preselect?: boolean;
  sortText?: string;
  filterText?: string;
  insertText?: string;
  /** 2 for a snippet. */
  insertTextFormat?: number;
  textEdit?: TextEdit | { newText: string; insert: Range; replace: Range };
  textEditText?: string;
  additionalTextEdits?: TextEdit[];
}

export interface CompletionList {
  isIncomplete: boolean;
  itemDefaults?: {
    editRange?: Range | { insert: Range; replace: Range };
    insertTextFormat?: number;
    data?: unknown;
  };
  items: CompletionItem[];
}

export interface SignatureHelp {
  signatures: {
    label: string;
    documentation?: string | MarkupContent;
    parameters?: { label: string | [number, number]; documentation?: string | MarkupContent }[];
    activeParameter?: number | null;
  }[];
  activeSignature?: number;
  activeParameter?: number | null;
}

export interface DocumentSymbol {
  name: string;
  detail?: string;
  kind: number;
  tags?: number[];
  range: Range;
  selectionRange: Range;
  children?: DocumentSymbol[];
}

export interface SymbolInformation {
  name: string;
  kind: number;
  tags?: number[];
  containerName?: string;
  location: Location;
}

export interface Command {
  title: string;
  command: string;
  arguments?: unknown[];
}

export interface CodeAction {
  title: string;
  kind?: string;
  isPreferred?: boolean;
  disabled?: { reason: string };
  edit?: WorkspaceEdit;
  command?: Command;
  data?: unknown;
}

/** The kind is a sum of 1 for new files, 2 for changes, and 4 for what is gone. */
export interface FileSystemWatcher {
  globPattern: string | { baseUri: string | { uri: string }; pattern: string };
  kind?: number;
}

/** What happened to a file: 1 if it is new, 2 if it has changed, and 3 if it is gone. */
export interface FileEvent {
  uri: string;
  type: 1 | 2 | 3;
}

export interface DocumentFilter {
  language?: string;
  scheme?: string;
  pattern?: unknown;
}

export interface Registration {
  id: string;
  method: string;
  registerOptions?: {
    documentSelector?: (DocumentFilter | string)[] | null;
    watchers?: FileSystemWatcher[];
    identifier?: string;
    triggerCharacters?: string[];
    resolveProvider?: boolean;
    prepareProvider?: boolean;
    commands?: string[];
  };
}

/** The errors that do not mean that something is wrong. */
export const SERVER_CANCELLED = -32802;
export const CONTENT_MODIFIED = -32801;
export const REQUEST_CANCELLED = -32800;
