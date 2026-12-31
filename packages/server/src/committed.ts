import { basename, dirname } from "node:path";
import { findCommitted, readCommitted } from "./git.ts";
import type { Run } from "./run.ts";
import { decode, isText, MAX_SIZE } from "./text-format.ts";

/** In milliseconds. This is how long it can take until another last commit shows. */
const INTERVAL = 1000;

/**
 * Finds the text that a file has in the last commit, for as long as it is not stopped. Calls back with the text at
 * first, and each time that it is another one. It is null if there is none, such as for a new file. The lines end with
 * "\n", like those in the document of the file.
 */
export function watchCommitted(run: Run, file: string, onChange: (text: string | null) => void) {
  const [directory, name] = [dirname(file), basename(file)];
  let text: string | null | undefined;
  /** The id of what was read last, or null if there was nothing. */
  let lastId: string | null | undefined;
  let stopped = false;

  const read = async () => {
    const found = await findCommitted(run, directory, name);
    const id = found?.id ?? null;
    if (id === lastId) return;
    const bytes = found && found.size <= MAX_SIZE ? await readCommitted(run, directory, name) : undefined;
    if (stopped) return;
    lastId = id;
    const now = bytes && isText(bytes) ? decode(bytes).text : null;
    if (now === text) return;
    text = now;
    onChange(now);
  };

  let timer: ReturnType<typeof setTimeout> | undefined;
  // It asks again and again, as the last commit can change in many ways, and Git can get to know the file later.
  const readAgain = async () => {
    await read();
    if (stopped) return;
    timer = setTimeout(readAgain, INTERVAL);
    timer.unref();
  };
  readAgain();

  return {
    /** The last text, or undefined if it is not known yet. */
    current: () => text,
    stop: () => {
      stopped = true;
      clearTimeout(timer);
    },
  };
}
