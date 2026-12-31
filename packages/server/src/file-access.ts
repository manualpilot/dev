import type { BigIntStats } from "node:fs";
import { constants } from "node:fs";
import { access, type FileHandle, open, readFile, readlink, stat, writeFile } from "node:fs/promises";
import { isInside } from "./sandbox/paths.ts";

/** How the server gets to the files of a session. All of these throw if the file is not there. */
export interface FileAccess {
  stat: (file: string) => Promise<BigIntStats>;
  read: (file: string) => Promise<Buffer>;
  isWritable: (file: string) => Promise<boolean>;
  /** Not with a new file in its place, as that would lose a link, and who can read it. */
  write: (file: string, text: string) => Promise<void>;
}

/** For the files of a session without a sandbox, wherever links lead to. */
export const anyFile: FileAccess = {
  stat: (file) => stat(file, { bigint: true }),
  read: (file) => readFile(file),
  isWritable: (file) => canWrite(file),
  write: (file, text) => writeFile(file, text),
};

/**
 * For the files in the clone of a sandboxed session. A program in there can put a link in the place of a file at any
 * moment, so this only looks at where a file is once it is open. One outside of the clone is as good as gone.
 */
export function filesIn(directory: string): FileAccess {
  const use = async <T>(file: string, flags: number, task: (handle: FileHandle) => Promise<T>) => {
    // It would wait for a pipe otherwise, until something opens the other end.
    const handle = await open(file, flags | constants.O_NONBLOCK);
    try {
      const path = await readlink(toPath(handle));
      if (!isInside(path, directory)) throw new Error(`'${file}' leads out of '${directory}'`);
      return await task(handle);
    } finally {
      await handle.close();
    }
  };
  return {
    stat: (file) => use(file, constants.O_RDONLY, (handle) => handle.stat({ bigint: true })),
    read: (file) =>
      use(file, constants.O_RDONLY, async (handle) => {
        if (!(await handle.stat()).isFile()) throw new Error(`'${file}' is not a file`);
        return handle.readFile();
      }),
    isWritable: (file) => use(file, constants.O_RDONLY, (handle) => canWrite(toPath(handle))),
    write: (file, text) =>
      use(file, constants.O_WRONLY, async (handle) => {
        if (!(await handle.stat()).isFile()) throw new Error(`'${file}' is not a file`);
        await handle.truncate(0);
        await handle.writeFile(text);
      }),
  };
}

function toPath({ fd }: FileHandle) {
  return `/proc/self/fd/${fd}`;
}

async function canWrite(file: string) {
  return access(file, constants.W_OK).then(
    () => true,
    () => false,
  );
}
