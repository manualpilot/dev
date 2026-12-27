/** In characters. */
export interface TerminalSize {
  cols: number;
  rows: number;
}

/** What a program printed while the terminal had a size. */
export interface TerminalOutput {
  size: TerminalSize;
  output: Uint8Array;
}

/** In bytes. Once there is more than the maximum, only the end of it is kept, so that this does not happen all the time. */
const MAX_LENGTH = 1024 * 1024;
const KEPT_LENGTH = MAX_LENGTH / 2;

/** Finds what sets or resets modes, such as the one for the mouse, and what resets everything. */
// biome-ignore lint/suspicious/noControlCharactersInRegex: These start with one.
const MODES = /\x1b\[\?([\d;]+)([hl])|\x1bc/g;

/** Keeps the last output of a terminal, which shows the same again in a window that opens it later. */
export class TerminalJournal {
  readonly #parts: { size: TerminalSize; chunks: Uint8Array[] }[];
  #length = 0;
  /** The modes that the output that is gone has left behind, and whether they are on. */
  readonly #modes = new Map<string, boolean>();

  constructor(size: TerminalSize) {
    this.#parts = [{ size, chunks: [] }];
  }

  /** For the output that comes next. */
  resize(size: TerminalSize) {
    const last = this.#parts.at(-1);
    if (last?.chunks.length === 0) last.size = size;
    else this.#parts.push({ size, chunks: [] });
  }

  add(chunk: Uint8Array) {
    this.#parts.at(-1)?.chunks.push(chunk);
    this.#length += chunk.length;
    if (this.#length > MAX_LENGTH) this.#shorten();
  }

  /** What to print for the terminal to look as it does now. */
  read(): TerminalOutput[] {
    const parts = this.#parts.map(({ size, chunks }) => ({ size, output: Buffer.concat(chunks) }));
    const modes = [...this.#modes].map(([mode, isOn]) => `\x1b[?${mode}${isOn ? "h" : "l"}`).join("");
    const [first] = parts;
    if (first && modes) first.output = Buffer.concat([Buffer.from(modes), first.output]);
    return parts;
  }

  #shorten() {
    while (this.#length > KEPT_LENGTH) {
      const [first] = this.#parts;
      if (!first) return;
      const output = Buffer.concat(first.chunks);
      const end = findCut(output, this.#length - KEPT_LENGTH);
      this.#keepModes(output.toString("latin1", 0, end));
      this.#length -= end;
      if (end === output.length && this.#parts.length > 1) this.#parts.shift();
      // A copy, as the whole output would stay in memory otherwise.
      else first.chunks = [new Uint8Array(output.subarray(end))];
    }
  }

  #keepModes(output: string) {
    for (const [, modes, letter] of output.matchAll(MODES)) {
      if (modes === undefined) this.#modes.clear();
      for (const mode of modes?.split(";") ?? []) {
        // It goes to the end, as the order can matter.
        this.#modes.delete(mode);
        this.#modes.set(mode, letter === "h");
      }
    }
  }
}

/** Finds a place from an index on where nothing is cut in two, which is after a line or else before a sequence. */
function findCut(output: Buffer, index: number) {
  if (index >= output.length) return output.length;
  const line = output.indexOf("\n", index);
  if (line !== -1) return line + 1;
  const sequence = output.indexOf("\x1b[", index);
  return sequence === -1 ? output.length : sequence;
}
