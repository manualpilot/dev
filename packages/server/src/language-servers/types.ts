import type { SharedPosition } from "./shared-text.ts";

export type { SharedPosition } from "./shared-text.ts";

/** One of the servers that a session can have. There is one for each version of TypeScript. */
export type LanguageServerId = "typescript-7" | "typescript-6" | "typescript-5" | "ty" | "rust-analyzer";

/** How it goes with a language server of a session. */
export interface LanguageServerStatus {
  id: LanguageServerId;
  state: "starting" | "ready" | "failed";
  /** Why it failed. */
  error?: string;
  /** What is missing of Rust: all of it, so that the server cannot start, or only the sources of its library. */
  missing?: "toolchain" | "rust-src";
}

/** Something that a language server has found in a file. The places go along with the text. */
export interface FileProblem {
  start: SharedPosition;
  end: SharedPosition;
  /** From 1 for an error to 4 for a hint. */
  severity: number;
  message: string;
  source?: string;
  code?: string;
  /** A page about the code. */
  link?: string;
  isUnnecessary?: true;
  isDeprecated?: true;
  related?: { place: FilePlace; message: string }[];
}

/** What those that have a file open get to know from its language server. */
export interface FileProblems {
  /** The one that the file has, if there is one for its language. */
  languageServer: LanguageServerId | null;
  problems: readonly FileProblem[];
}

/** Both are counted from 0. */
export interface TextPosition {
  line: number;
  character: number;
}

export interface TextRange {
  start: TextPosition;
  end: TextPosition;
}

/**
 * A file that a language server knows: one in the worktree, by its path as in FileNode, or one somewhere else, by its
 * whole path. If the session has a sandbox, the latter is a path in there.
 */
export type FileReference = { path: string } | { external: string };

/** A part of a file. */
export interface FilePlace {
  file: FileReference;
  range: TextRange;
}

/** Puts a text in the place of a part of one that the window has open. */
export interface SharedEdit {
  start: SharedPosition;
  end: SharedPosition;
  text: string;
}

export interface HoverAnswer {
  /** As Markdown, without images. */
  text: string;
  range?: TextRange;
}

/** A list can be long, so what is as usual is left out. */
export interface CompletionAnswer {
  /** To ask for the rest of an item. */
  list: string;
  /** Whether there can be others after the next character. */
  isIncomplete: boolean;
  items: readonly CompletionEntry[];
}

export interface CompletionEntry {
  label: string;
  /** What shows right after the label, and at the end of the line. */
  detail?: string;
  description?: string;
  /** The number that the protocol has for it. */
  kind?: number;
  /** What it inserts, if that is not the label. */
  insert?: string;
  isSnippet?: true;
  sort?: string;
  filter?: string;
  /** How many characters it replaces before and after the cursor. Without these, that is the word there. */
  before?: number;
  after?: number;
  isDeprecated?: true;
  isPreselected?: true;
}

/** What only shows for the item that is picked, with what it changes somewhere else, such as an import. */
export interface CompletionDetails {
  detail?: string;
  /** As Markdown, without images. */
  documentation?: string;
  edits: readonly SharedEdit[];
}

export interface SignatureAnswer {
  signatures: {
    label: string;
    documentation?: string;
    parameters: { label: string | [number, number]; documentation?: string }[];
    activeParameter?: number;
  }[];
  activeSignature: number;
  activeParameter: number;
}

export interface SymbolEntry {
  name: string;
  detail: string;
  /** The number that the protocol has for it. */
  kind: number;
  isDeprecated?: true;
  range: TextRange;
  selection: TextRange;
  children: readonly SymbolEntry[];
}

/** Something that a language server can change, such as to fix an error. */
export interface ActionEntry {
  title: string;
  kind?: string;
  isPreferred?: true;
}

export interface ActionAnswer {
  /** To run one of them, by its place in the list. */
  list: string;
  actions: readonly ActionEntry[];
}
