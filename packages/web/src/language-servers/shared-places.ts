import type { SharedEdit, SharedPosition } from "@manualpilot/mp-dev-server/language-servers";
import type { editor, IRange } from "modern-monaco/editor-core";
import {
  createAbsolutePositionFromRelativePosition,
  createRelativePositionFromTypeIndex,
  decodeRelativePosition,
  encodeRelativePosition,
  encodeStateVector,
  type Text as SharedText,
} from "yjs";

/** Writes what a document has, for the server to know whether it has all of that too. */
export function encodeState({ doc }: SharedText) {
  return doc ? encodeStateVector(doc).toBase64() : "";
}

/** Writes a place in a text so that it stays where it is when others change the text. */
export function toSharedPosition(text: SharedText, offset: number): SharedPosition {
  return encodeRelativePosition(createRelativePositionFromTypeIndex(text, offset)).toBase64();
}

/** Finds where a part of a text is now. Returns undefined if it is not there. */
export function findRange(
  model: editor.ITextModel,
  text: SharedText,
  { start, end }: Pick<SharedEdit, "start" | "end">,
): IRange | undefined {
  const [from, to] = [findOffset(text, start), findOffset(text, end)];
  if (from === undefined || to === undefined) return;
  const first = model.getPositionAt(from);
  // What was between them can be gone, and something else can be there.
  const last = model.getPositionAt(Math.max(from, to));
  return {
    startLineNumber: first.lineNumber,
    startColumn: first.column,
    endLineNumber: last.lineNumber,
    endColumn: last.column,
  };
}

function findOffset({ doc }: SharedText, position: SharedPosition) {
  if (!doc) return;
  try {
    const relative = decodeRelativePosition(Uint8Array.fromBase64(position));
    return createAbsolutePositionFromRelativePosition(relative, doc)?.index;
  } catch {}
}
