import type { RunningCommand } from "../run.ts";
import { DatabaseError, type DatabaseResponse } from "./types.ts";

/** Waits for what a process answers. Throws if that is an error, or if the signal said meanwhile that it should stop. */
export async function readAnswer<Answer>({ stdout, exited }: RunningCommand, signal?: AbortSignal) {
  const output = await new Response(stdout).text();
  const code = await exited;
  signal?.throwIfAborted();
  if (code !== 0) throw new DatabaseError("The query stopped before it was done");
  const response: DatabaseResponse = JSON.parse(output);
  if ("error" in response) throw new DatabaseError(response.error, response.isUnavailable);
  return response.answer as Answer;
}
