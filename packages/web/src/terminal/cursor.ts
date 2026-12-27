import type { Preferences } from "@manualpilot/develop-server/preferences";

export interface Cursor {
  style: Preferences["terminal.cursorStyle"];
  isBlinking: boolean;
}

export type UnfocusedCursorStyle = Preferences["terminal.unfocusedCursorStyle"];

/** The numbers that Restty has for how it draws a cursor. */
export const DRAWN_STYLES = { block: 0, bar: 1, underline: 2, outline: 3 } as const;

/** What a program prints for a cursor that blinks. One that does not has the next number. */
const NUMBERS = { block: 1, underline: 3, bar: 5 };

/** Finds what resets everything, what sets the cursor or resets it, and what sets modes, of which 12 is for blinking. */
// biome-ignore lint/suspicious/noControlCharactersInRegex: These start with one.
const CHANGES = /\x1bc|\x1b\[(\d*) q|\x1b\[\?([\d;]+)[hl]/g;

/** The start of one of those at the end of the output, which goes on in what comes next. */
// biome-ignore lint/suspicious/noControlCharactersInRegex: These start with one.
const CUT = /\x1b(\[(\d* ?|\?[\d;]*))?$/;

/** Gives a terminal the cursor of the user, for as long as no program picks another one. Restty has no option for this. */
export class CursorDefault {
  #sequence: string;
  #isReplaced = false;
  #rest = "";

  constructor(cursor: Cursor | undefined) {
    this.#sequence = createSequence(cursor);
  }

  /** Returns what to print for the change to show. */
  set(cursor: Cursor | undefined) {
    this.#sequence = createSequence(cursor);
    return this.#isReplaced ? "" : this.#sequence;
  }

  /** Adds the cursor of the user to the output, wherever that goes back to the one of Restty. */
  addTo(output: string) {
    const all = this.#rest + output;
    this.#rest = CUT.exec(all)?.[0] ?? "";
    return all
      .slice(0, all.length - this.#rest.length)
      .replace(CHANGES, (change, number?: string, modes?: string) => {
        if (modes === undefined) this.#isReplaced = Number(number ?? 0) !== 0;
        else if (!modes.split(";").includes("12")) return change;
        return this.#isReplaced ? change : change + this.#sequence;
      });
  }
}

function createSequence(cursor: Cursor | undefined) {
  return cursor ? `\x1b[${NUMBERS[cursor.style] + (cursor.isBlinking ? 0 : 1)} q` : "";
}
