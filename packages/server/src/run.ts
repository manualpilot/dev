import { readdir, readFile } from "node:fs/promises";

export interface RunOptions {
  cwd: string;
  /** A stream can go on while the command runs. */
  stdin?: Buffer | ReadableStream<Uint8Array>;
  /** Kills the command when it says so. */
  signal?: AbortSignal;
}

/** A command that runs. What it prints as errors is not kept. */
export type RunningCommand = Pick<
  Bun.Subprocess<NonNullable<RunOptions["stdin"]> | "ignore", "pipe", "ignore">,
  "stdout" | "exited"
>;

/**
 * Starts a command for a session, in its sandbox if it has one. All that the server runs on the files of a session has to
 * go through this, as a program in the sandbox can have changed them, and what is in them can start others. Git does
 * that, for example. Throws if the command cannot start, or if there should be a sandbox and there is none.
 */
export type Run = (command: readonly string[], options: RunOptions) => Promise<RunningCommand>;

/** For sessions without a sandbox. */
export const runDirectly: Run = async (command, options) => spawnCommand(command, options);

/** What both have in common. */
export function spawnCommand(
  command: readonly string[],
  { cwd, stdin, signal }: RunOptions,
  env: Record<string, string | undefined> = process.env,
): RunningCommand {
  return Bun.spawn([...command], {
    cwd,
    env,
    stdin: stdin ?? "ignore",
    stdout: "pipe",
    stderr: "ignore",
    signal,
    killSignal: "SIGKILL",
  });
}

export interface ServiceOptions {
  cwd: string;
  /** Besides those that every command gets. */
  variables?: Readonly<Record<string, string>>;
}

/** A command that goes on until it is stopped, with a conversation over its input and output. */
export interface Service
  extends Pick<Bun.Subprocess<"pipe", "pipe", "pipe">, "stdin" | "stdout" | "stderr" | "exited"> {
  /** Ends it, with all that it has started. */
  stop: () => Promise<void>;
}

/** Starts a service for a session, in its sandbox if it has one. Throws when a Run does too. */
export type StartService = (command: readonly string[], options: ServiceOptions) => Promise<Service>;

/** In milliseconds. This is how long a service has to end by itself. */
const STOP_DELAY = 2000;

/** For sessions without a sandbox. It gets a session of the system, so that what it starts can be found later. */
export function spawnService(
  command: readonly string[],
  cwd: string,
  env: Record<string, string | undefined>,
): Service {
  const child = Bun.spawn([...command], {
    cwd,
    env,
    stdio: ["pipe", "pipe", "pipe"],
    detached: true,
  });
  const { pid, stdin, stdout, stderr, exited } = child;
  // What it leaves behind ends right after it. Later, the system can have given its id to something else.
  const ended = exited.then(async () => {
    while ((await killSession(pid, "SIGKILL")) > 0) await Bun.sleep(10);
  });
  const stop = async () => {
    if (child.exitCode === null && child.signalCode === null) {
      await killSession(pid, "SIGTERM");
      await Promise.race([exited, Bun.sleep(STOP_DELAY)]);
      child.kill("SIGKILL");
    }
    await ended;
  };
  return { stdin, stdout, stderr, exited, stop };
}

/**
 * Sends a signal to all processes in a session of the system, which has the id of its first one. Groups are not enough
 * for that, as a program can give those that it starts one of their own. Returns how many there were.
 */
async function killSession(id: number, signal: NodeJS.Signals) {
  const names = (await readdir("/proc")).filter((name) => /^\d+$/.test(name));
  const found = await Promise.all(
    names.map(async (name) => {
      const stat = await readFile(`/proc/${name}/stat`, "utf8").catch(() => "");
      // The name of the program is in brackets, and can have any character in it.
      const [state, , , session] = stat.slice(stat.lastIndexOf(")") + 2).split(" ");
      return Number(session) === id && state !== "Z" ? [Number(name)] : [];
    }),
  );
  const processes = found.flat();
  for (const member of processes) {
    try {
      process.kill(member, signal);
    } catch {
      // It has ended by itself.
    }
  }
  return processes.length;
}
