import type { Database } from "bun:sqlite";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { userInfo } from "node:os";
import { basename, delimiter, join } from "node:path";
import type { ServerWebSocket } from "bun";
import { Elysia, type Static, t } from "elysia";
import { isSameOrigin, type SessionDocumentName } from "./documents.ts";
import { getConfigDirectory } from "./preferences.ts";
import { prepareHooks } from "./shell-hooks/index.ts";
import { TerminalJournal, type TerminalSize } from "./terminal-journal.ts";
import { StatusTracker, type TerminalStatus } from "./terminal-status.ts";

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

export interface TerminalState {
  /** The name of the program in the foreground. It is the shell while that waits for the user. */
  program: string;
  status: TerminalStatus;
}

/** The terminals of a session, by their ids. Only those that have started are in it. */
export type TerminalStates = Readonly<Record<string, TerminalState>>;

interface Watcher {
  sessionId: number;
  onChange: (terminals: TerminalStates) => void;
  /** The JSON of what it got last. */
  last: string;
}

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

/** In milliseconds. The system does not tell when another program comes to the foreground. */
const CHECK_INTERVAL = 1000;

/** The flag of a terminal that gives a program whole lines. A shell has it off while the user types at its prompt. */
const ICANON = process.platform === "darwin" ? 0x100 : 0x2;

/** What is about the server, or about the terminal that it was started from, and not about the user. */
const NOT_INHERITED =
  /^(NODE_ENV|PORT|DATABASE_PATH|TRUST_PROXY|NODE|npm_.*|BUN_INTERNAL_.*|COLUMNS|LINES|SHLVL|TERM_PROGRAM.*|TMUX.*)$/;

/** What systemd tells the server when it runs as a service. */
const FROM_SYSTEMD =
  /^(NOTIFY_SOCKET|INVOCATION_ID|JOURNAL_STREAM|SYSTEMD_EXEC_PID|MANAGERPID.*|MEMORY_PRESSURE_.*)$/;

/** Where the images are that were pasted in a terminal. */
export function getImageDirectory(directory = getConfigDirectory()) {
  return join(directory, "pasted-images");
}

/**
 * Keeps the terminals of the sessions. One starts when the first window shows it, with the shell of the user in the
 * worktree of the session, and goes on until that ends or its tab closes, whether or not a window shows it. All windows
 * that do show the same. The directory is for the files that they need.
 */
export function openTerminals(
  db: Database,
  checkInterval = CHECK_INTERVAL,
  directory = getConfigDirectory(),
) {
  const findSession = db.query<{ worktree: string }, [{ id: number }]>(
    "SELECT worktree FROM sessions WHERE id = $id",
  );
  const terminals = new Map<string, Terminal>();
  const watchers = new Set<Watcher>();
  let timer: Timer | undefined;

  const listStates = (sessionId: number): TerminalStates => {
    const prefix = `session-${sessionId}/`;
    const own = [...terminals].filter(([name]) => name.startsWith(prefix));
    return Object.fromEntries(
      own.map(([name, { program, status }]) => [name.slice(prefix.length), { program, status }]),
    );
  };
  /** Tells the watchers how the terminals are now, if they do not know that yet. */
  const tell = () => {
    for (const watcher of watchers) {
      const states = listStates(watcher.sessionId);
      const json = JSON.stringify(states);
      if (json === watcher.last) continue;
      watcher.last = json;
      watcher.onChange(states);
    }
  };
  const check = async () => {
    if (terminals.size === 0) return;
    // If the system cannot tell, they stay as they are.
    const processes = await listProcessesLater().catch(() => []);
    for (const terminal of terminals.values()) terminal.update(processes);
    tell();
  };

  const start = (name: string, size: TerminalSize) => {
    const id = parseTerminalName(name);
    const session = id === undefined ? undefined : findSession.get({ id });
    if (!session) return;
    const terminal = new Terminal(session.worktree, size, join(directory, "shell-hooks"), {
      onStatus: tell,
      onEnd: () => {
        // It may have made way for another one.
        if (terminals.get(name) === terminal) terminals.delete(name);
        tell();
      },
    });
    terminals.set(name, terminal);
    tell();
    return terminal;
  };
  const close = (name: string) => {
    terminals.get(name)?.close();
    terminals.delete(name);
    tell();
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
    /** For when the server stops. */
    closeAll: () => {
      clearInterval(timer);
      watchers.clear();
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
    /** Saves an image for the programs in a terminal, and returns its path, or undefined if there is no such terminal. */
    addImage: (name: string, image: Uint8Array, extension: string) =>
      terminals.get(name)?.addImage(getImageDirectory(directory), image, extension),
    /** The name of the program that the shell waits for, if there is one. */
    findProcess: (name: string) => terminals.get(name)?.findProcess(),
    /** Counts the terminals with a program that the shell waits for. */
    countBusy: () => findBusy([...terminals]).length,
    /** The terminals of a session with a program that the shell waits for, by the ids of their views. */
    listBusy: (sessionId: number) =>
      findBusy([...terminals].filter(([name]) => parseTerminalName(name) === sessionId)).map(
        ({ name, program }) => ({ id: name.slice(name.indexOf("/") + 1), program }),
      ),
    /** The name of the shell that the next one starts with. */
    getShell: () => basename(findShell()),
    /** Calls back with the terminals of a session each time that something about them changes. */
    watch: (sessionId: number, onChange: Watcher["onChange"]) => {
      const watcher: Watcher = { sessionId, onChange, last: JSON.stringify(listStates(sessionId)) };
      watchers.add(watcher);
      if (watchers.size === 1) {
        timer = setInterval(check, checkInterval);
        timer.unref();
      }
      return {
        current: () => listStates(sessionId),
        stop: () => {
          watchers.delete(watcher);
          if (watchers.size === 0) clearInterval(timer);
        },
      };
    },
  };
}

class Terminal {
  readonly #process: Bun.Subprocess;
  readonly #journal: TerminalJournal;
  #size: TerminalSize;
  readonly #windows = new Map<Window, Viewer>();
  /** The window that was used last. Only the replies of this one count, as all of them have the same to say. */
  #lastUsed: Window | undefined;
  #program: string;
  readonly #tracker = new StatusTracker();
  readonly #onStatus: () => void;
  /** Whether the user has typed something. What runs before that is the profile. */
  #hasInput = false;
  /** The paths of the images that were pasted in it. */
  readonly #images: string[] = [];

  constructor(
    directory: string,
    size: TerminalSize,
    hooksDirectory: string,
    { onStatus, onEnd }: { onStatus: () => void; onEnd: () => void },
  ) {
    this.#size = size;
    this.#onStatus = onStatus;
    this.#journal = new TerminalJournal(size);
    const shell = findShell();
    this.#program = basename(shell);
    const env = getEnvironment(shell);
    // It also works without the hooks, if there is no place for their files.
    const hooks = attempt(() => prepareHooks(shell, hooksDirectory, env));
    this.#process = Bun.spawn([shell, ...(hooks?.args ?? [])], {
      // The dash makes it a login shell, which loads the profile of the user.
      argv0: `-${basename(shell)}`,
      cwd: directory,
      env: { ...env, ...hooks?.env },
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

  /** The name of the program in the foreground, as of the last update. */
  get program() {
    return this.#program;
  }

  get status() {
    return this.#tracker.status;
  }

  update(processes: readonly Process[]) {
    const foreground = findForeground(processes, this.shell);
    if (!foreground) return;
    this.#program = foreground.name;
    if (!this.#hasInput) return;
    const isAtPrompt = ((this.#process.terminal?.localFlags ?? ICANON) & ICANON) === 0;
    this.#tracker.check({ isBusy: foreground.isBusy, isAtPrompt });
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
    if (type === "input") {
      this.#lastUsed = window;
      this.#hasInput = true;
    }
    if (this.#lastUsed === window) this.#process.terminal?.write(data);
  }

  /** The image stays until the terminal closes. */
  addImage(directory: string, image: Uint8Array, extension: string) {
    const path = join(directory, `${crypto.randomUUID()}.${extension}`);
    this.#images.push(path);
    mkdirSync(directory, { recursive: true, mode: 0o700 });
    writeFileSync(path, image, { mode: 0o600 });
    return path;
  }

  findProcess() {
    const foreground = findForeground(listProcesses(), this.shell);
    return foreground?.isBusy ? foreground.name : undefined;
  }

  /** The system tells the shell, which ends with all that runs in it. */
  close() {
    const windows = [...this.#windows.keys()];
    this.#windows.clear();
    const foreground = attempt(() => findForeground(listProcesses(), this.shell));
    this.#process.terminal?.close();
    // A program can go on without its terminal, unless it is also told to end. Most have ended already.
    if (foreground?.isBusy) attempt(() => process.kill(-foreground.group, "SIGTERM"));
    for (const window of windows) window.close();
    for (const path of this.#images.splice(0)) attempt(() => rmSync(path, { force: true }));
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
    const { status } = this;
    const answer = this.#tracker.read(output);
    if (answer) this.#process.terminal?.write(answer);
    if (this.status !== status) this.#onStatus();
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

  /**
   * Makes it as wide as the widest window that shows it, so that the others do not change how its text flows. A window
   * with less room shows a part of the width. All of them have room for the height.
   */
  #fit() {
    const sizes = [...this.#windows.values()].map(({ size }) => size);
    if (sizes.length === 0) return;
    const cols = Math.max(...sizes.map((size) => size.cols));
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
      // For when an image is pasted. A program only gets text, which is the path of the image then.
      .post(
        "/terminals/images",
        async ({ query, body: { image }, status }) => {
          const [, extension] = /^image\/([a-z0-9-]+)/.exec(image.type) ?? [];
          if (extension === undefined) return status(415, { error: "Not an image" });
          const path = terminals.addImage(query.name, await image.bytes(), extension);
          return path === undefined ? status(404, { error: "There is no such terminal" }) : { path };
        },
        { query: t.Object({ name: t.String() }), body: t.Object({ image: t.File() }) },
      )
  );
}

function send(window: Window, event: TerminalEvent) {
  window.sendText(JSON.stringify(event));
}

/** A process of the system. */
interface Process {
  id: number;
  group: number;
  /** The group in the foreground of its terminal, if it has one. */
  foreground: number;
  name: string;
}

/** Prints a line for each process. */
const LIST_COMMAND = ["ps", "-A", "-o", "pid=", "-o", "pgid=", "-o", "tpgid=", "-o", "comm="];

function listProcesses() {
  return parseProcesses(Bun.spawnSync(LIST_COMMAND).stdout.toString());
}

/** The same, but the server goes on with other things until it is there. */
async function listProcessesLater() {
  return parseProcesses(await new Response(Bun.spawn(LIST_COMMAND, { stderr: "ignore" }).stdout).text());
}

function parseProcesses(list: string): Process[] {
  return [...list.matchAll(/^\s*(\d+)\s+(\d+)\s+(-?\d+)\s+(.+?)\s*$/gm)].map(
    ([, id, group, foreground, command = ""]) => ({
      id: Number(id),
      group: Number(group),
      foreground: Number(foreground),
      name: toProgramName(command),
    }),
  );
}

function toProgramName(command: string) {
  // Node gives its main thread a name, which the system then has for the whole process.
  if (/^(node-)?MainThread$/.test(command)) return "node";
  // On macOS it can have the whole path, and a login shell starts with a dash. A program can also pick a name itself,
  // such as "npm exec a/b".
  return command.replace(/^(-|\S*\/)(?=.)/, "");
}

/** Finds what is in the foreground of a terminal, by the id of its shell. It is busy if the shell waits for that. */
function findForeground(processes: readonly Process[], shell: number) {
  const own = processes.find(({ id }) => id === shell);
  if (!own || own.foreground <= 0) return;
  const members = processes.filter(({ group }) => group === own.foreground);
  // The first one of a group can be gone before the others.
  const first = members.find(({ id }) => id === own.foreground) ?? members[0];
  return first && { group: own.foreground, name: first.name, isBusy: own.foreground !== own.group };
}

/** Finds the terminals with a program that the shell waits for, and the name of that. */
function findBusy(terminals: readonly (readonly [name: string, Terminal])[]) {
  if (terminals.length === 0) return [];
  const processes = listProcesses();
  return terminals.flatMap(([name, { shell }]) => {
    const foreground = findForeground(processes, shell);
    return foreground?.isBusy ? [{ name, program: foreground.name }] : [];
  });
}

function findShell() {
  return process.env.SHELL || userInfo().shell || "/bin/sh";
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
