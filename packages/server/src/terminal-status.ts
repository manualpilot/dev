import { constants } from "node:os";

/**
 * How it goes with the commands in a terminal: whether one runs, or else how the last one ended. It is idle before the
 * first one, and when there is no telling. A command that runs can also say itself how it goes, as AI agents do. Only
 * such a one is ever blocked, which is when it waits for the user.
 */
export type TerminalStatus = "idle" | "running" | "blocked" | "succeeded" | "failed";

/**
 * What the hooks of a shell print when a command starts, and when it ends, with its exit code. Or what a program prints
 * to report how it goes, which is the Program Status Protocol: https://www.superlogical.com/rex/docs/build/program-status.
 * The last one is a full reset of the terminal.
 *
 * The protocol also has the prompt of a shell (OSC 133;A) end what a program has reported. That is not in here, as some
 * agents print the same around their messages, and the hooks tell when a program has ended.
 */
const MARK =
  // biome-ignore lint/suspicious/noControlCharactersInRegex: These start with one.
  /\x1b\]7717;(?<hook>start|end;(?<exitCode>\d{1,3}))\x07|\x1b\]7501;(?<report>[^\x07\x1b]{0,4086})(?:\x07|\x1b\\)|\x1bc/g;
/** That of a report. */
const MAX_MARK_LENGTH = 4096;

/** The report with which a program asks whether the terminal knows the protocol, and the answer that it does. */
const QUERY = "?";
const ANSWER = "\x1b]7501;?\x1b\\";

/** The states that a program can report. */
const REPORTED = new Map<string | undefined, TerminalStatus>([
  ["idle", "idle"],
  ["working", "running"],
  ["blocked", "blocked"],
  ["done", "succeeded"],
  ["error", "failed"],
]);

/** The id of a task of a program, below that of the task that it is a part of. The program itself has none. */
const TASK_ID = /^(?=.{0,128}$)[\w.+-]{1,32}(?:\/[\w.+-]{1,32}){0,7}$/;
const PROGRAM = "";
const MAX_TASKS = 256;

/** The exit code of a command that has not ended, but was suspended with Ctrl+Z. */
const SUSPENDED = 128 + constants.signals.SIGTSTP;

/** Finds the status of a terminal in what its shell prints. */
export class StatusTracker {
  /** The status by what the shell does. */
  #command: TerminalStatus = "idle";
  /** What the command has reported about itself and its tasks, by their ids. The last one is the latest. */
  readonly #reports = new Map<string, TerminalStatus>();
  /** Whether the shell prints the marks. */
  #hasHooks = false;
  /** Whether it looked at the last check as if it does not anymore. */
  #isDoubtful = false;
  /** The end of the output, where a mark can have started. */
  #rest = "";
  #hasEnded = false;

  get status() {
    return this.#command === "running" ? (this.#findReported() ?? "running") : this.#command;
  }

  /** Whether there was a mark for the end of a command, or for the first prompt. */
  get hasEnded() {
    return this.#hasEnded;
  }

  /** Returns what the terminal has to answer to the program. */
  read(output: Uint8Array) {
    const text = this.#rest + Buffer.from(output).toString("latin1");
    let end = 0;
    let answer = "";
    for (const { 0: mark, index, groups: { hook, exitCode, report } = {} } of text.matchAll(MARK)) {
      end = index + mark.length;
      if (report === QUERY) answer += ANSWER;
      else if (report !== undefined) this.#addReport(report);
      else this.#reports.clear();
      if (hook === undefined) continue;
      this.#command = exitCode === undefined ? "running" : this.#findResult(Number(exitCode));
      this.#hasHooks = true;
      this.#hasEnded ||= exitCode !== undefined;
    }
    this.#rest = text.slice(Math.max(end, text.length - MAX_MARK_LENGTH + 1));
    return answer;
  }

  /**
   * For a shell without the hooks, which only shows whether it waits for a program. This is to be called again and
   * again, as such a shell can also take the place of another one, with "exec". That one is at its prompt then, although
   * the command has not ended.
   */
  check({ isBusy, isAtPrompt }: { isBusy: boolean; isAtPrompt: boolean }) {
    const isDoubtful = this.#hasHooks && this.#command === "running" && !isBusy && isAtPrompt;
    // A program that has just started can look like this too, but only once.
    if (isDoubtful && this.#isDoubtful) this.#hasHooks = false;
    this.#isDoubtful = isDoubtful;
    if (this.#hasHooks) return;
    this.#command = isBusy ? "running" : "idle";
    if (!isBusy) this.#reports.clear();
  }

  #findResult(exitCode: number): TerminalStatus {
    // There also is a prompt after a line without a command.
    if (this.#command !== "running") return this.#command;
    // With the first prompt, it was the profile that ran.
    if (!this.#hasHooks || exitCode === SUSPENDED) return "idle";
    return exitCode === 0 ? "succeeded" : "failed";
  }

  /** A report has pairs of a key and a value, and takes the place of the last one with the same id. */
  #addReport(report: string) {
    const pairs = new Map(report.split(":").map((pair) => parsePair(pair)));
    const { id = PROGRAM, state } = Object.fromEntries(pairs);
    if (pairs.has("id") && !TASK_ID.test(id)) return;
    const status = REPORTED.get(state);
    if (status === undefined && state !== "clear") return;
    this.#reports.delete(id);
    if (status !== undefined) {
      this.#reports.set(id, status);
      const [oldest] = this.#reports.keys();
      if (this.#reports.size > MAX_TASKS && oldest !== undefined) this.#reports.delete(oldest);
      return;
    }
    for (const other of this.#reports.keys()) {
      if (id === PROGRAM || other.startsWith(`${id}/`)) this.#reports.delete(other);
    }
  }

  /**
   * What the program says about itself counts for more than its tasks, unless one of those waits for the user, or still
   * goes on while the program is idle.
   */
  #findReported() {
    const all = new Set(this.#reports.values());
    if (all.has("blocked")) return "blocked";
    const own = this.#reports.get(PROGRAM);
    if (own && !(own === "idle" && all.has("running"))) return own;
    return (["running", "failed", "succeeded", "idle"] as const).find((status) => all.has(status));
  }
}

function parsePair(pair: string): [key: string, value: string] {
  const index = pair.indexOf("=");
  return [pair.slice(0, Math.max(index, 0)).trim(), pair.slice(index + 1).trim()];
}
