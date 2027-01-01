import {
  createAbsolutePositionFromRelativePosition,
  createRelativePositionFromTypeIndex,
  type Doc,
  decodeRelativePosition,
  decodeStateVector,
  encodeRelativePosition,
  getState,
  type YTextEvent,
} from "yjs";
import { FILE_TEXT } from "../file-text.ts";
import type { TextEdit as Edit } from "../text-edits.ts";
import { LineIndex, movePosition } from "./positions.ts";
import type { ContentChange, Position, Range } from "./protocol.ts";

/** How many changes of a text stay known. An answer that is older than that is about another text. */
const MAX_HISTORY = 200;

/** In milliseconds. This is how long a question waits for the changes that the window has made before it. */
const STATE_TIMEOUT = 5000;

/** A place in a shared text that stays where it is when others change the text, as base64. */
export type SharedPosition = string;

/**
 * Follows the text in a document, and turns each change into those that a language server understands. Each text has a
 * version, which goes up with every change.
 */
export class FollowedText {
  readonly #doc: Doc;
  readonly #onChange: (changes: ContentChange[]) => void;
  #text: string;
  #lines: LineIndex | undefined;
  #version = 1;
  #isStopped = false;
  /** What happened to the last versions, in their order. The last one led to the current version. */
  #history: (readonly ContentChange[])[] = [];

  constructor(doc: Doc, onChange: (changes: ContentChange[]) => void) {
    this.#doc = doc;
    this.#onChange = onChange;
    this.#text = this.#shared.toString();
    this.#shared.observe(this.#handleChange);
  }

  get #shared() {
    return this.#doc.getText(FILE_TEXT);
  }

  get text() {
    return this.#text;
  }

  get version() {
    return this.#version;
  }

  get lines() {
    this.#lines ??= new LineIndex(this.#text);
    return this.#lines;
  }

  /** Makes changes for everyone that has the document open. */
  apply(edits: readonly { start: SharedPosition; end: SharedPosition; text: string }[]) {
    this.#doc.transact(() => {
      for (const { start, end, text } of edits) {
        const [from, to] = [this.fromShared(start), this.fromShared(end)];
        if (from === undefined || to === undefined) continue;
        this.#shared.delete(from, Math.max(to - from, 0));
        this.#shared.insert(from, text);
      }
    });
  }

  stop() {
    if (this.#isStopped) return;
    this.#isStopped = true;
    this.#shared.unobserve(this.#handleChange);
  }

  /** Finds where a part of an older version is now. Returns undefined if that is too long ago. */
  toCurrent({ start, end }: Range, version: number): Range | undefined {
    const missed = this.#version - version;
    if (missed < 0 || missed > this.#history.length) return;
    const changes = this.#history.slice(this.#history.length - missed).flat();
    const move = (position: Position, isEnd: boolean) =>
      changes.reduce((moved, change) => movePosition(moved, change, isEnd), position);
    return { start: move(start, false), end: move(end, true) };
  }

  /** Finds the places of a part of an older version that stay right from now on. */
  toSharedRange(range: Range, version: number) {
    const current = this.toCurrent(range, version);
    if (!current) return;
    const { start, end } = this.lines.toOffsets(current);
    return { start: this.toShared(start), end: this.toShared(end, true) };
  }

  /** The start of a part stays at the character after it, and the end at the one before. */
  toShared(offset: number, isEnd = false): SharedPosition {
    const position = createRelativePositionFromTypeIndex(this.#shared, offset, isEnd ? -1 : 0);
    return Buffer.from(encodeRelativePosition(position)).toString("base64");
  }

  /** Returns undefined if it is not a place in this text. */
  fromShared(position: SharedPosition) {
    try {
      const relative = decodeRelativePosition(Buffer.from(position, "base64"));
      const absolute = createAbsolutePositionFromRelativePosition(relative, this.#doc);
      return absolute?.type === this.#shared ? absolute.index : undefined;
    } catch {}
  }

  /**
   * Waits until the document has all changes that a window had when it asked something, which come in another way than
   * the question. Returns whether it has them.
   */
  async waitFor(state: string, signal: AbortSignal) {
    let wanted: Map<number, number>;
    try {
      wanted = decodeStateVector(Buffer.from(state, "base64"));
    } catch {
      return false;
    }
    const hasAll = () => [...wanted].every(([client, clock]) => getState(this.#doc.store, client) >= clock);
    if (hasAll()) return true;
    const { promise, resolve } = Promise.withResolvers<boolean>();
    const check = () => hasAll() && resolve(true);
    const giveUp = () => resolve(false);
    const timer = setTimeout(giveUp, STATE_TIMEOUT);
    this.#doc.on("update", check);
    this.#doc.on("destroy", giveUp);
    signal.addEventListener("abort", giveUp);
    try {
      return await promise;
    } finally {
      clearTimeout(timer);
      this.#doc.off("update", check);
      this.#doc.off("destroy", giveUp);
      signal.removeEventListener("abort", giveUp);
    }
  }

  readonly #handleChange = ({ delta }: YTextEvent) => {
    const edits = toEdits(delta);
    const now = this.#shared.toString();
    const { lines } = this;
    // From the end, as each of them is for the text after the one before it, and the places of the others stay the same.
    const ordered = edits.toReversed();
    const expected = ordered.reduce(
      (text, { index, remove, insert }) => text.slice(0, index) + insert + text.slice(index + remove),
      this.#text,
    );
    // Yjs puts something else in the place of half an emoji, and does not tell.
    const isRight = expected === now;
    const changes = isRight
      ? ordered.map(({ index, remove, insert }) => ({
          range: { start: lines.toPosition(index), end: lines.toPosition(index + remove) },
          text: insert,
        }))
      : [{ text: now }];
    this.#text = now;
    this.#lines = undefined;
    this.#version++;
    // There is no telling where something from before is now.
    if (isRight) this.#history.push(changes);
    else this.#history = [];
    if (this.#history.length > MAX_HISTORY) this.#history.shift();
    if (changes.length > 0) this.#onChange(changes);
  };
}

/** Finds the changes to a text, in their order, with the places that they have in the text before all of them. */
function toEdits(delta: YTextEvent["delta"]) {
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
    edit.insert += typeof insert === "string" ? insert : "";
    edit.remove += remove;
    index += remove;
  }
  return edits;
}
