import type { SessionDocumentName } from "@manualpilot/mp-dev-server/documents";
import type { FileReference, TextPosition, TextRange } from "@manualpilot/mp-dev-server/language-servers";
import type { IPosition, IRange, Uri } from "modern-monaco/editor-core";
import type { Monaco } from "../files/monaco.ts";

/** What the address of a file outside of the worktree starts with. */
const EXTERNAL = "external";

/**
 * The address that the editor has for a file which is not open in it. One that is has the same path, but also a number of
 * its own.
 */
export function toUri(monaco: Monaco, session: SessionDocumentName, file: FileReference): Uri {
  const [scheme, path] = "path" in file ? ["file", `/${file.path}`] : [EXTERNAL, file.external];
  return monaco.Uri.from({ scheme, path: `/${session}${path}` });
}

/** The other way around. Returns undefined for what is not a file, such as a buffer. */
export function parseUri({ scheme, path }: Pick<Uri, "scheme" | "path">) {
  const [, session, rest] = /^\/(session-[1-9]\d*)(\/.+)$/s.exec(path) ?? [];
  if (session === undefined || rest === undefined) return;
  const file: FileReference | undefined =
    scheme === EXTERNAL ? { external: rest } : scheme === "file" ? { path: rest.slice(1) } : undefined;
  return file && { session: session as SessionDocumentName, file };
}

/** How the editor names a file or a directory, which is from the worktree if it is in there. */
export function toLabel(uri: Pick<Uri, "scheme" | "path">) {
  const path = uri.path.replace(/^\/session-[1-9]\d*(?=\/|$)/, "");
  return uri.scheme === EXTERNAL ? path || "/" : path.slice(1);
}

/** The editor counts from 1. */
export function toEditorPosition({ line, character }: TextPosition): IPosition {
  return { lineNumber: line + 1, column: character + 1 };
}

export function toEditorRange({ start, end }: TextRange): IRange {
  return {
    startLineNumber: start.line + 1,
    startColumn: start.character + 1,
    endLineNumber: end.line + 1,
    endColumn: end.character + 1,
  };
}

export function toTextPosition({ lineNumber, column }: IPosition): TextPosition {
  return { line: lineNumber - 1, character: column - 1 };
}
