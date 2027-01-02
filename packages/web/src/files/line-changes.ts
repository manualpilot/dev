import { DEFAULT_THEME } from "@mantine/core";
import type { editor } from "modern-monaco/editor-core";
import { diffIndices } from "node-diff3";
import type { Monaco } from "./monaco.ts";
import "./line-changes.css";

/** Lines that are not as they were, from the first to the last one, which count from 1. */
export interface LineChange {
  /** Where lines were removed there are none left, so that has the line before them, or the first one if there is none. */
  type: "added" | "modified" | "removed-below" | "removed-above";
  first: number;
  last: number;
}

const { green, blue } = DEFAULT_THEME.colors;

/** Darker than the reds of the page, as those are almost the same as the one of an error on the scroll bar. */
const REMOVED_COLOR = "#8b1a1a";

/**
 * On the scroll bar, which cannot have those of the CSS file. They are the same in both color schemes, as the editor
 * would keep the ones of the other scheme for a file that does not show when that changes.
 */
const SCROLL_BAR_COLORS: Record<LineChange["type"], string> = {
  added: green[7],
  modified: blue[6],
  "removed-below": REMOVED_COLOR,
  "removed-above": REMOVED_COLOR,
};

/** In milliseconds. The lines are compared once nobody has changed the text for this long. */
const DELAY = 100;

/** Finds which lines of a text are not as in the one before. */
export function findLineChanges(before: readonly string[], now: readonly string[]): LineChange[] {
  return diffIndices([...before], [...now]).map(({ buffer1: [, removed], buffer2: [start, added] }) => {
    if (added > 0) {
      return { type: removed > 0 ? "modified" : "added", first: start + 1, last: start + added };
    }
    const line = Math.max(start, 1);
    return { type: start > 0 ? "removed-below" : "removed-above", first: line, last: line };
  });
}

/**
 * Marks the lines that are not as in another text next to their numbers and on the scroll bar, for as long as the model
 * exists. In between, the marks move along with their lines.
 */
export function markLineChanges(monaco: Monaco, model: editor.ITextModel) {
  let before: string[] | undefined;
  let marks: string[] = [];

  const update = () => {
    if (model.isDisposed()) return;
    const changes = before ? findLineChanges(before, model.getLinesContent()) : [];
    marks = model.deltaDecorations(
      marks,
      changes.map(({ type, first, last }) => ({
        range: { startLineNumber: first, startColumn: 1, endLineNumber: last, endColumn: 1 },
        options: {
          linesDecorationsClassName: `line-change line-${type}`,
          overviewRuler: {
            color: SCROLL_BAR_COLORS[type],
            position: monaco.editor.OverviewRulerLane.Left,
          },
        },
      })),
    );
  };

  let timer: ReturnType<typeof setTimeout> | undefined;
  model.onDidChangeContent(() => {
    clearTimeout(timer);
    if (before) timer = setTimeout(update, DELAY);
  });

  return {
    /** Takes null if there is nothing to compare with, and then there are no marks. */
    compareWith: (text: string | null) => {
      clearTimeout(timer);
      before = text?.split("\n");
      update();
    },
  };
}
