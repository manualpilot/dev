import { constants } from "node:os";

/**
 * How it goes with the commands in a terminal: whether one runs, or else how the last one ended. It is idle before the
 * first one, and when there is no telling.
 */
export type TerminalStatus = "idle" | "running" | "succeeded" | "failed";

/** What the hooks of a shell print when a command starts, and when it ends, with its exit code. */
// biome-ignore lint/suspicious/noControlCharactersInRegex: These start with one.
const MARK = /\x1b\]7717;(?:start|end;(\d{1,3}))\x07/g;
const MAX_MARK_LENGTH = "\x1b]7717;end;255\x07".length;

/** The exit code of a command that has not ended, but was suspended with Ctrl+Z. */
const SUSPENDED = 128 + constants.signals.SIGTSTP;

/** Finds the status of a terminal in what its shell prints. */
export class StatusTracker {
  #status: TerminalStatus = "idle";
  /** Whether the shell prints the marks. */
  #hasHooks = false;
  /** Whether it looked at the last check as if it does not anymore. */
  #isDoubtful = false;
  /** The end of the output, where a mark can have started. */
  #rest = "";

  get status() {
    return this.#status;
  }

  read(output: Uint8Array) {
    const text = this.#rest + Buffer.from(output).toString("latin1");
    let end = 0;
    for (const { 0: mark, 1: exitCode, index } of text.matchAll(MARK)) {
      end = index + mark.length;
      this.#status = exitCode === undefined ? "running" : this.#findResult(Number(exitCode));
      this.#hasHooks = true;
    }
    this.#rest = text.slice(Math.max(end, text.length - MAX_MARK_LENGTH + 1));
  }

  /**
   * For a shell without the hooks, which only shows whether it waits for a program. This is to be called again and
   * again, as such a shell can also take the place of another one, with "exec". That one is at its prompt then, although
   * the command has not ended.
   */
  check({ isBusy, isAtPrompt }: { isBusy: boolean; isAtPrompt: boolean }) {
    const isDoubtful = this.#hasHooks && this.#status === "running" && !isBusy && isAtPrompt;
    // A program that has just started can look like this too, but only once.
    if (isDoubtful && this.#isDoubtful) this.#hasHooks = false;
    this.#isDoubtful = isDoubtful;
    if (!this.#hasHooks) this.#status = isBusy ? "running" : "idle";
  }

  #findResult(exitCode: number): TerminalStatus {
    // There also is a prompt after a line without a command.
    if (this.#status !== "running") return this.#status;
    // With the first prompt, it was the profile that ran.
    if (!this.#hasHooks || exitCode === SUSPENDED) return "idle";
    return exitCode === 0 ? "succeeded" : "failed";
  }
}
