import { cp, mkdir, open, rename, rm, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import type { Run, RunOptions } from "./run.ts";

/** What the user can do with the files of a session. All of these throw if it does not work. */
export interface FileActions {
  move: (from: string, to: string) => Promise<void>;
  /** With all that is in it, for a directory. There must not be anything at the other path. */
  copy: (from: string, to: string) => Promise<void>;
  /** It does not matter if it is gone already. */
  remove: (path: string) => Promise<void>;
  /** Also makes the directories that it goes in. There must not be anything at the path. */
  create: (path: string, text: string) => Promise<void>;
  /** Makes directories, each of them after the one that it is in. There must not be anything at the paths. */
  makeDirectories: (paths: readonly string[]) => Promise<void>;
  /**
   * Makes a file of what comes in, in a directory that is there. There must not be anything at the path. Nothing stays
   * if less comes in than the size, in bytes, such as when the browser is closed.
   */
  receive: (path: string, content: ReadableStream<Uint8Array>, size: number) => Promise<void>;
}

/** For a session without a sandbox. */
export const directActions: FileActions = {
  move: rename,
  copy: (from, to) =>
    cp(from, to, { recursive: true, force: false, errorOnExist: true, verbatimSymlinks: true }),
  remove: (path) => rm(path, { recursive: true, force: true }),
  create: async (path, text) => {
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, text, { flag: "wx" });
  },
  makeDirectories: async (paths) => {
    for (const path of paths) await mkdir(path);
  },
  receive: async (path, content, size) => {
    const handle = await open(path, "wx");
    try {
      for await (const chunk of content) await handle.writeFile(chunk);
      if ((await handle.stat()).size !== size) throw new Error(`'${path}' is not complete`);
    } catch (error) {
      await rm(path, { force: true });
      throw error;
    } finally {
      await handle.close();
    }
  },
};

/** Takes the path and the size. With "set -C", it fails if there is a file. */
const RECEIVE = `
  : > "$1" || exit 1
  cat >> "$1" && [ "$(wc -c < "$1")" -eq "$2" ] && exit
  rm -f -- "$1"
  exit 1
`;

/** Does it all in the sandbox of a session, where a link in the place of a directory leads to nothing else. */
export function actionsIn(directory: string, run: Run): FileActions {
  const start = async (command: string[], stdin?: RunOptions["stdin"]) => {
    const code = await (await run(command, { cwd: directory, stdin })).exited;
    if (code) throw new Error(`${command[0]} stopped with code ${code}`);
  };
  return {
    move: (from, to) => start(["mv", "--no-target-directory", "--", from, to]),
    copy: (from, to) => start(["cp", "--archive", "--no-target-directory", "--", from, to]),
    remove: (path) => start(["rm", "--recursive", "--force", "--", path]),
    create: (path, text) =>
      // With "set -C", it fails if there is a file.
      start(["sh", "-Cc", 'mkdir -p -- "$2" && cat > "$1"', "sh", path, dirname(path)], Buffer.from(text)),
    // There can be more of them than what fits in the arguments of one command.
    makeDirectories: (paths) => start(["xargs", "--null", "mkdir", "--"], Buffer.from(paths.join("\0"))),
    receive: (path, content, size) => start(["sh", "-Cc", RECEIVE, "sh", path, String(size)], content),
  };
}
