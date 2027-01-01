import { getServerCommand } from "../sandbox/bubblewrap.ts";
import { readAnswer } from "./answers.ts";
import type { DatabasePlace } from "./types.ts";

/** Asks a process about a database on a server, given the argument that starts it and what it gets to do. */
export async function requestAnswer<Answer>(
  command: string,
  content: unknown,
  { run, isSandboxed }: DatabasePlace,
  signal?: AbortSignal,
) {
  signal?.throwIfAborted();
  // The process stops the query when this ends. If it was killed, that would go on in the database.
  const stdin = new ReadableStream<Uint8Array>({
    start: (controller) => {
      controller.enqueue(Buffer.from(`${JSON.stringify(content)}\n`));
      const close = () => {
        try {
          controller.close();
        } catch {
          // The process has ended by itself.
        }
      };
      signal?.addEventListener("abort", close, { once: true });
    },
  });
  // Not in the worktree, as Bun would load the .env file from there.
  const child = await run([...getServerCommand(isSandboxed), command], { cwd: "/", stdin });
  return readAnswer<Answer>(child, signal);
}
