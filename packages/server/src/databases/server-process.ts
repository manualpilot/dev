import { createInterface } from "node:readline";
import type { DatabaseResponse } from "./types.ts";

/** In milliseconds. This is how long it can take to stop a query. */
const STOP_TIMEOUT = 2000;

/**
 * Answers one request about a database on a server, which is JSON in the first line of the input. The signal says that it
 * should stop, which is when the input ends. It is a process of its own as it can be in a sandbox, which can connect to
 * other places than the server, and as nobody knows how large the rows are.
 */
export async function runServerProcess<Request>(
  respond: (request: Request, signal: AbortSignal) => Promise<DatabaseResponse>,
) {
  const stopping = new AbortController();
  const lines = createInterface({ input: process.stdin });
  const request = await new Promise<Request>((resolve) => {
    lines.once("line", (line) => resolve(JSON.parse(line)));
    lines.once("close", () => {
      stopping.abort();
      setTimeout(() => process.exit(1), STOP_TIMEOUT);
    });
  });
  await Bun.write(Bun.stdout, JSON.stringify(await respond(request, stopping.signal)));
  process.exit();
}
