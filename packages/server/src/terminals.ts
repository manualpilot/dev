import type { Database } from "bun:sqlite";
import { userInfo } from "node:os";
import { basename, delimiter } from "node:path";
import type { ServerWebSocket } from "bun";
import { Elysia, type Static, t } from "elysia";
import { isSameOrigin, type SessionDocumentName } from "./documents.ts";
import { TerminalJournal, type TerminalSize } from "./terminal-journal.ts";

/** A terminal of a session, by the id of the view that it has a tab for. */
export type TerminalName = `${SessionDocumentName}/${TerminalId}`;
export type TerminalId = `terminal-${number}`;

/**
 * What a window tells about a terminal that it shows. First comes the size that it has room for, and again each time
 * that this changes. A reply is what the terminal itself has to say to a program that asks for something. The window also
 * tells how much of the output it has printed since it connected, in bytes.
 */
export type TerminalRequest = Static<typeof REQUEST>;
const REQUEST = t.Union([
  t.Object({
    type: t.Literal("size"),
    cols: t.Integer({ minimum: 1, maximum: 0xffff }),
    rows: t.Integer({ minimum: 1, maximum: 0xffff }),
  }),
  t.Object({ type: t.Literal("input"), data: t.String() }),
  t.Object({ type: t.Literal("reply"), data: t.String() }),
  t.Object({ type: t.Literal("printed"), length: t.Integer({ minimum: 0 }) }),
]);

/**
 * What a window gets about a terminal, other than the output, which is binary. After "start" comes what was there already,
 * with the sizes that it was for, and then "live". A window that could not keep up gets all this again. After "end" the
 * shell is gone.
 */
export type TerminalEvent =
  | { type: "start" }
  | ({ type: "size" } & TerminalSize)
  | { type: "live" }
  | { type: "end" }
  | { type: "error"; error: string };

type Window = Pick<ServerWebSocket, "sendText" | "sendBinary" | "close">;

/** What a terminal knows about a window that shows it. */
interface Viewer {
  /** What it has room for. */
  size: TerminalSize;
  /** How much output it got, and how much of that it has printed, in bytes. */
  sent: number;
  printed: number;
  /** Whether it gets no output for now. */
  isBehind: boolean;
}

/**
 * In bytes. A window that has more than this still to print gets no more until it has done so. Otherwise it would go on
 * for long after the program has stopped. This has to be more than there is in a journal.
 */
const MAX_BEHIND = 2 * 1024 * 1024;

/** What is about the server, or about the terminal that it was started from, and not about the user. */
const NOT_INHERITED =
  /^(NODE_ENV|PORT|DATABASE_PATH|TRUST_PROXY|NODE|npm_.*|BUN_INTERNAL_.*|COLUMNS|LINES|SHLVL|TERM_PROGRAM.*|TMUX.*)$/;

/** What systemd tells the server when it runs as a service. */
const FROM_SYSTEMD =
  /^(NOTIFY_SOCKET|INVOCATION_ID|JOURNAL_STREAM|SYSTEMD_EXEC_PID|MANAGERPID.*|MEMORY_PRESSURE_.*)$/;

/**
 * Keeps the terminals of the sessions. One starts when the first window shows it, with the shell of the user in the
 * worktree of the session, and goes on until that ends or its tab closes, whether or not a window shows it. All windows
 * that do show the same.
 */
export function openTerminals(db: Database) {
  const findSession = db.query<{ worktree: string }, [{ id: number }]>(
    "SELECT worktree FROM sessions WHERE id = $id",
  );
  const terminals = new Map<string, Terminal>();

  const start = (name: string, size: TerminalSize) => {
    const id = parseTerminalName(name);
    const session = id === undefined ? undefined : findSession.get({ id });
    if (!session) return;
    const terminal = new Terminal(session.worktree, size, () => {
      // It may have made way for another one.
      if (terminals.get(name) === terminal) terminals.delete(name);
    });
    terminals.set(name, terminal);
    return terminal;
  };
  const close = (name: string) => {
    terminals.get(name)?.close();
    terminals.delete(name);
  };

  return {
    close,
    /** Closes the ones of sessions that are gone. */
    prune: () => {
      for (const name of terminals.keys()) {
        const id = parseTerminalName(name);
        if (id === undefined || !findSession.get({ id })) close(name);
      }
    },
    closeAll: () => {
      for (const name of terminals.keys()) close(name);
    },
    receive: (window: Window, name: string, request: TerminalRequest) => {
      if (request.type === "printed") return terminals.get(name)?.confirm(window, request.length);
      if (request.type !== "size") return terminals.get(name)?.receive(window, request.data, request.type);
      const { cols, rows } = request;
      try {
        const terminal = terminals.get(name) ?? start(name, { cols, rows });
        if (terminal) return terminal.show(window, { cols, rows });
      } catch (error) {
        console.error(error);
      }
      send(window, { type: "error", error: "The server could not start the shell" });
    },
    leave: (window: Window, name: string) => terminals.get(name)?.leave(window),
    /** The name of the program that the shell waits for, if there is one. */
    findProcess: (name: string) => terminals.get(name)?.findProcess(),
    /** Counts the terminals with a program that the shell waits for. */
    countBusy: () => findForegroundGroups([...terminals.values()].map(({ shell }) => shell)).length,
  };
}

class Terminal {
  readonly #process: Bun.Subprocess;
  readonly #journal: TerminalJournal;
  #size: TerminalSize;
  readonly #windows = new Map<Window, Viewer>();
  /** The window that was used last. Only the replies of this one count, as all of them have the same to say. */
  #lastUsed: Window | undefined;

  constructor(directory: string, size: TerminalSize, onEnd: () => void) {
    this.#size = size;
    this.#journal = new TerminalJournal(size);
    const shell = process.env.SHELL || userInfo().shell || "/bin/sh";
    this.#process = Bun.spawn([shell], {
      // The dash makes it a login shell, which loads the profile of the user.
      argv0: `-${basename(shell)}`,
      cwd: directory,
      env: getEnvironment(shell),
      terminal: { ...size, data: (_, output) => this.#print(output) },
      onExit: () => {
        this.#tell({ type: "end" });
        this.close();
        onEnd();
      },
    });
  }

  /** The id of its process. */
  get shell() {
    return this.#process.pid;
  }

  show(window: Window, size: TerminalSize) {
    this.#lastUsed = window;
    const known = this.#windows.get(window);
    if (known) known.size = size;
    else {
      const viewer = { size, sent: 0, printed: 0, isBehind: false };
      this.#windows.set(window, viewer);
      this.#start(window, viewer);
    }
    this.#fit();
  }

  /** For when a window has printed this much. */
  confirm(window: Window, length: number) {
    const viewer = this.#windows.get(window);
    if (!viewer) return;
    viewer.printed = length;
    if (!viewer.isBehind || viewer.sent > length) return;
    viewer.isBehind = false;
    this.#start(window, viewer);
  }

  leave(window: Window) {
    if (!this.#windows.delete(window)) return;
    if (this.#lastUsed === window) this.#lastUsed = this.#windows.keys().next().value;
    this.#fit();
  }

  receive(window: Window, data: string, type: "input" | "reply") {
    if (!this.#windows.has(window)) return;
    if (type === "input") this.#lastUsed = window;
    if (this.#lastUsed === window) this.#process.terminal?.write(data);
  }

  findProcess() {
    const [group] = findForegroundGroups([this.shell]);
    // The first one of a group can be gone before the others.
    return group && (basename(readProcesses([group], "comm")) || "A process");
  }

  /** The system tells the shell, which ends with all that runs in it. */
  close() {
    const windows = [...this.#windows.keys()];
    this.#windows.clear();
    const [group] = attempt(() => findForegroundGroups([this.shell])) ?? [];
    this.#process.terminal?.close();
    // A program can go on without its terminal, unless it is also told to end. Most have ended already.
    if (group) attempt(() => process.kill(-group, "SIGTERM"));
    for (const window of windows) window.close();
  }

  #start(window: Window, viewer: Viewer) {
    send(window, { type: "start" });
    for (const { size, output } of this.#journal.read()) {
      send(window, { type: "size", ...size });
      window.sendBinary(output);
      viewer.sent += output.length;
    }
    send(window, { type: "live" });
  }

  #print(output: Uint8Array) {
    this.#journal.add(output);
    for (const [window, viewer] of this.#windows) {
      if (viewer.isBehind) continue;
      window.sendBinary(output);
      viewer.sent += output.length;
      viewer.isBehind = viewer.sent - viewer.printed > MAX_BEHIND;
    }
  }

  #tell(event: TerminalEvent) {
    for (const window of this.#windows.keys()) send(window, event);
  }

  /** Makes it as large as all windows that show it have room for. */
  #fit() {
    const sizes = [...this.#windows.values()].map(({ size }) => size);
    if (sizes.length === 0) return;
    const cols = Math.min(...sizes.map((size) => size.cols));
    const rows = Math.min(...sizes.map((size) => size.rows));
    if (cols === this.#size.cols && rows === this.#size.rows) return;
    this.#size = { cols, rows };
    this.#journal.resize(this.#size);
    this.#tell({ type: "size", cols, rows });
    this.#process.terminal?.resize(cols, rows);
  }
}

/** The API for the terminals, under /terminals. It is a WebSocket, with the name of the terminal as a parameter. */
export function createTerminalsApi(terminals: ReturnType<typeof openTerminals>) {
  return (
    new Elysia()
      .ws("/terminals", {
        query: t.Object({ name: t.String() }),
        body: REQUEST,
        beforeHandle: ({ request, status }) => {
          if (!isSameOrigin(request)) throw status(403, { error: "Not allowed from another site" });
        },
        message: ({ raw, data }, request) => terminals.receive(raw, data.query.name, request),
        close: ({ raw, data }) => terminals.leave(raw, data.query.name),
      })
      // For before its tab closes, which also ends what runs in it.
      .get("/terminals/process", ({ query }) => ({ process: terminals.findProcess(query.name) ?? null }), {
        query: t.Object({ name: t.String() }),
      })
  );
}

function send(window: Window, event: TerminalEvent) {
  window.sendText(JSON.stringify(event));
}

/** Finds the groups of processes that shells wait for, by their ids. There is none for a shell that waits for the user. */
function findForegroundGroups(shells: readonly number[]) {
  if (shells.length === 0) return [];
  const lines = readProcesses(shells, "pgid", "tpgid").split("\n");
  return lines.flatMap((line) => {
    const [own, foreground] = line.trim().split(/\s+/).map(Number);
    return foreground && foreground > 0 && foreground !== own ? [foreground] : [];
  });
}

/** Reads what the system knows about processes, with a line for each. There is none for one that is gone. */
function readProcesses(ids: readonly number[], ...fields: string[]) {
  const options = fields.flatMap((field) => ["-o", `${field}=`]);
  return Bun.spawnSync(["ps", ...options, "-p", ids.join(",")])
    .stdout.toString()
    .trim();
}

function attempt<T>(task: () => T) {
  try {
    return task();
  } catch {}
}

/** Finds the id of the session that a terminal is of. */
function parseTerminalName(name: string) {
  const [, id] = /^session-([1-9]\d*)\/terminal-[1-9]\d*$/.exec(name) ?? [];
  return id === undefined ? undefined : Number(id);
}

/** The environment of the server, as it would be in a terminal of the user. */
function getEnvironment(shell: string) {
  const inherited = Object.entries(process.env).filter(
    ([name]) => !NOT_INHERITED.test(name) && !FROM_SYSTEMD.test(name),
  );
  const { PATH = "", ...others } = Object.fromEntries(inherited);
  // Bun adds these for the scripts of a package.
  const path = PATH.split(delimiter).filter(
    (entry) => !/\/node_modules\/\.bin$|\/bun-node-[^/]*$/.test(entry),
  );
  return {
    ...others,
    PATH: path.join(delimiter),
    SHELL: shell,
    TERM: "xterm-256color",
    COLORTERM: "truecolor",
  };
}
