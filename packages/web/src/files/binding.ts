import type { editor } from "modern-monaco/editor-core";
import { type Text as SharedText, UndoManager } from "yjs";
import type { Monaco } from "./monaco.ts";

/** Takes some characters out of a text, and puts others in their place. The place is that before any other change. */
interface Edit {
  index: number;
  remove: number;
  insert: string;
}

/**
 * Keeps the text in the editor the same as a shared one, both ways, for as long as both exist. Undo and redo are only
 * for the changes of this window, and leave those of others alone.
 */
export function bindText(
  monaco: Monaco,
  model: editor.ITextModel,
  text: SharedText,
  getEditor: () => editor.ICodeEditor | undefined,
) {
  /** Marks the changes from the editor. */
  const origin = {};
  const undoManager = new UndoManager(text, { trackedOrigins: new Set([origin]) });
  let isReceiving = false;

  model.onDidChangeContent(({ changes }) => {
    if (isReceiving) return;
    text.doc?.transact(() => {
      // From the end, so that the places of the others stay the same.
      for (const change of changes.toSorted((a, b) => b.rangeOffset - a.rangeOffset)) {
        text.delete(change.rangeOffset, change.rangeLength);
        text.insert(change.rangeOffset, change.text);
      }
    }, origin);
  });

  text.observe(({ delta }, { origin: by }) => {
    if (by === origin) return;
    const edits = toEdits(delta);
    const editor = getEditor();
    // The editor would take a cursor along with what someone else types right there, and mix up the two texts.
    const offsets = editor?.getSelections()?.map((selection) => {
      const anchor = model.getOffsetAt(selection.getSelectionStart());
      const head = model.getOffsetAt(selection.getPosition());
      return [moveOffset(anchor, edits, anchor < head), moveOffset(head, edits, head < anchor)] as const;
    });

    isReceiving = true;
    try {
      const toRange = ({ index, remove }: Edit) =>
        monaco.Range.fromPositions(model.getPositionAt(index), model.getPositionAt(index + remove));
      model.applyEdits(edits.map((edit) => ({ range: toRange(edit), text: edit.insert })));
    } finally {
      isReceiving = false;
    }

    const last = edits.at(-1);
    if (by === undoManager && last) {
      // The cursor goes to what was undone.
      const position = model.getPositionAt(moveOffset(last.index, edits) + last.insert.length);
      editor?.setPosition(position);
      editor?.revealPositionInCenterIfOutsideViewport(position);
    } else if (editor && offsets) {
      const selections = offsets.map(([anchor, head]) =>
        monaco.Selection.fromPositions(model.getPositionAt(anchor), model.getPositionAt(head)),
      );
      const isMoved = editor.getSelections()?.some((now, i) => !now.equalsSelection(selections[i] ?? now));
      if (isMoved) editor.setSelections(selections);
    }
  });

  // All ways to undo go through the model.
  Object.assign(model, {
    undo: () => void undoManager.undo(),
    redo: () => void undoManager.redo(),
    canUndo: () => undoManager.canUndo(),
    canRedo: () => undoManager.canRedo(),
  } satisfies Partial<editor.ITextModel>);
}

function toEdits(delta: { retain?: number; insert?: unknown; delete?: number }[]) {
  const edits: Edit[] = [];
  let index = 0;
  let edit: Edit | undefined;
  for (const { retain, insert = "", delete: remove = 0 } of delta) {
    if (retain !== undefined) {
      index += retain;
      edit = undefined;
      continue;
    }
    if (!edit) {
      edit = { index, remove: 0, insert: "" };
      edits.push(edit);
    }
    edit.insert += insert;
    edit.remove += remove;
    index += remove;
  }
  return edits;
}

/**
 * Finds where a place in a text is after some changes. What is added right there comes after it, but not for the start
 * of a selection, as that would grow.
 */
function moveOffset(offset: number, edits: Edit[], isStart = false) {
  return edits.reduce((result, { index, remove, insert }) => {
    if (index > offset || (index === offset && !(isStart && remove === 0))) return result;
    return result + insert.length - Math.min(remove, offset - index);
  }, offset);
}
