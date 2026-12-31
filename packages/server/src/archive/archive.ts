import type { Run } from "../run.ts";
import { getServerCommand } from "../sandbox/bubblewrap.ts";
import { ARCHIVE_COMMAND, CHECK } from "./archive-command.ts";

/** Makes ZIP archives of the directories in a worktree, by their paths from there. Both stop when the signal says so. */
export interface Archives {
  /** Finds something that would stop an archive, and returns the path of that. */
  findUnreadable: (path: string, signal: AbortSignal) => Promise<string | undefined>;
  /** The archive breaks off with an error if something in the directory cannot be read. */
  open: (path: string, signal: AbortSignal) => Promise<ReadableStream<Uint8Array>>;
}

/** For the worktree of a session, in its sandbox if it has one. */
export function archivesIn(worktree: string, run: Run, isSandboxed: boolean): Archives {
  const start = async (args: string[], signal: AbortSignal) => {
    const command = [...getServerCommand(isSandboxed), ARCHIVE_COMMAND, ...args];
    const child = await run(command, { cwd: worktree, signal });
    // What came out until then would look like all of it otherwise.
    const checkEnd = new TransformStream<Uint8Array, Uint8Array>({
      flush: async () => {
        const code = await child.exited;
        if (code !== 0) throw new Error(`The archive of '${args[0]}' ended with code ${code}`);
      },
    });
    return child.stdout.pipeThrough(checkEnd);
  };
  return {
    findUnreadable: async (path, signal) =>
      (await new Response(await start([path, CHECK], signal)).text()) || undefined,
    open: (path, signal) => start([path], signal),
  };
}
