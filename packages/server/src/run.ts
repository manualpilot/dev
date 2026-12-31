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
