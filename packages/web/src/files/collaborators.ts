import type { HocuspocusProvider } from "@hocuspocus/provider";
import type { editor } from "modern-monaco/editor-core";
import {
  createAbsolutePositionFromRelativePosition,
  createRelativePositionFromJSON,
  createRelativePositionFromTypeIndex,
  type RelativePosition,
  relativePositionToJSON,
  type Text as SharedText,
} from "yjs";
import type { Monaco } from "./monaco.ts";
import "./collaborators.css";

export type Awareness = NonNullable<HocuspocusProvider["awareness"]>;

/** What each window that has a file open tells the others. */
interface Collaborator {
  /** When it opened the file, in milliseconds. */
  since: number;
  /** One of those in the CSS file. */
  color: number;
  /** These are missing until it has put the cursor somewhere. They stay in their place when the text changes. */
  anchor?: RelativePosition;
  head?: RelativePosition;
}

/** As many as there are in the CSS file. */
const COLOR_COUNT = 8;

/**
 * Shows where the others that have the file open are, and what they have selected, each in a color of its own. Tells
 * them the same about this editor. Returns a function that stops this.
 */
export function shareCursors(
  monaco: Monaco,
  editor: editor.ICodeEditor,
  text: SharedText,
  awareness: Awareness,
) {
  const model = editor.getModel();
  const { doc } = text;
  if (!model || !doc) return () => {};

  const getOthers = () =>
    [...awareness.getStates()]
      .filter(([id]) => id !== awareness.clientID)
      .map(([, state]) => state as Partial<Collaborator>);

  const since = performance.timeOrigin + performance.now();
  /** Takes the first color that is free. Of two with the same one, the one that came last takes another. */
  const pickColor = () => {
    const mine = awareness.getLocalState()?.color;
    const others = getOthers();
    if (mine !== undefined && !others.some((other) => other.color === mine && (other.since ?? 0) < since)) {
      return;
    }
    const taken = new Set(others.map(({ color }) => color));
    const free = Array.from({ length: COLOR_COUNT }, (_, color) => color).find((color) => !taken.has(color));
    awareness.setLocalStateField("color", free ?? awareness.clientID % COLOR_COUNT);
  };

  const share = () => {
    const selection = editor.getSelection();
    // The changes of others can move the cursor of someone who has never been in the editor.
    const isPlaced = editor.hasTextFocus() || awareness.getLocalState()?.head !== undefined;
    if (!selection || !isPlaced) return;
    // It belongs to the character before it, so that it stays there when someone else types in the same place.
    const toRelative = (position: { lineNumber: number; column: number }) =>
      relativePositionToJSON(createRelativePositionFromTypeIndex(text, model.getOffsetAt(position), -1));
    awareness.setLocalState({
      ...awareness.getLocalState(),
      anchor: toRelative(selection.getSelectionStart()),
      head: toRelative(selection.getPosition()),
    });
  };

  const toRange = monaco.Range.fromPositions;
  const decorations = editor.createDecorationsCollection();
  const draw = () => {
    const toPosition = (relative: unknown) => {
      const position = createRelativePositionFromJSON(relative);
      const absolute = createAbsolutePositionFromRelativePosition(position, doc);
      return absolute && model.getPositionAt(absolute.index);
    };
    decorations.set(
      getOthers().flatMap(({ color, anchor, head }) => {
        const [from, to] = [anchor && toPosition(anchor), head && toPosition(head)];
        if (!from || !to || color === undefined) return [];
        const className = `collaborator-${color % COLOR_COUNT}`;
        const cursor = {
          range: toRange(to),
          options: { beforeContentClassName: `collaborator-cursor ${className}` },
        };
        if (from.equals(to)) return [cursor];
        const selection = {
          range: from.isBefore(to) ? toRange(from, to) : toRange(to, from),
          options: { className: `collaborator-selection ${className}` },
        };
        return [selection, cursor];
      }),
    );
  };

  const handleChange = () => {
    pickColor();
    draw();
  };
  awareness.setLocalState({ since });
  awareness.on("change", handleChange);
  handleChange();
  const listeners = [
    editor.onDidFocusEditorText(share),
    editor.onDidChangeCursorSelection(share),
    model.onDidChangeContent(draw),
  ];

  return () => {
    awareness.off("change", handleChange);
    awareness.setLocalState(null);
    for (const listener of listeners) listener.dispose();
    decorations.clear();
  };
}
