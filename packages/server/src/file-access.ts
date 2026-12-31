import type { BigIntStats } from "node:fs";
import { constants } from "node:fs";
import { access, type FileHandle, open, readFile, readlink, stat, writeFile } from "node:fs/promises";
import { isInside } from "./sandbox/paths.ts";

/** How the server gets to the files of a session. All of these throw if the file is not there. */
export interface FileAccess {
  stat: (file: string) => Promise<BigIntStats>;
  read: (file: string) => Promise<Buffer>;
  /** Reads a file bit by bit, as it can be larger than the memory. */
  stream: (file: string) => Promise<ReadableStream<Uint8Array>>;
  isWritable: (file: string) => Promise<boolean>;
  /** Not with a new file in its place, as that would lose a link, and who can read it. */
  write: (file: string, text: string) => Promise<void>;
}

/** In bytes. This is how much of a file a stream reads at a time. */
const CHUNK_SIZE = 256 * 1024;

/** For the files of a session without a sandbox, wherever links lead to. */
export const anyFile: FileAccess = {
  stat: (file) => stat(file, { bigint: true }),
  read: (file) => readFile(file),
  stream: async (file) => streamFrom(await open(file, constants.O_RDONLY | constants.O_NONBLOCK)),
  isWritable: (file) => canWrite(file),
  write: (file, text) => writeFile(file, text),
};

/**
 * For the files in the clone of a sandboxed session. A program in there can put a link in the place of a file at any
 * moment, so this only looks at where a file is once it is open. One outside of the clone is as good as gone.
 */
export function filesIn(directory: string): FileAccess {
  const openInside = async (file: string, flags: number) => {
    // It would wait for a pipe otherwise, until something opens the other end.
    const handle = await open(file, flags | constants.O_NONBLOCK);
    try {
      const path = await readlink(toPath(handle));
      if (!isInside(path, directory)) throw new Error(`'${file}' leads out of '${directory}'`);
      return handle;
    } catch (error) {
      await handle.close();
      throw error;
    }
  };
  const use = async <T>(file: string, flags: number, task: (handle: FileHandle) => Promise<T>) => {
    const handle = await openInside(file, flags);
    try {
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
    stream: async (file) => streamFrom(await openInside(file, constants.O_RDONLY)),
    isWritable: (file) => use(file, constants.O_RDONLY, (handle) => canWrite(toPath(handle))),
    write: (file, text) =>
      use(file, constants.O_WRONLY, async (handle) => {
        if (!(await handle.stat()).isFile()) throw new Error(`'${file}' is not a file`);
        await handle.truncate(0);
        await handle.writeFile(text);
      }),
  };
}

/** Reads a file that is open, and closes it after that. It ends where the file does now, as that can still grow. */
async function streamFrom(handle: FileHandle): Promise<ReadableStream<Uint8Array>> {
  const stats = await handle.stat();
  if (!stats.isFile()) {
    await handle.close();
    throw new Error("This is not a file");
  }
  let left = stats.size;
  return new ReadableStream({
    pull: async (controller) => {
      try {
        const { buffer, bytesRead } = await handle.read(Buffer.allocUnsafe(Math.min(left, CHUNK_SIZE)));
        if (bytesRead > 0) controller.enqueue(buffer.subarray(0, bytesRead));
        left -= bytesRead;
        if (left > 0 && bytesRead > 0) return;
        controller.close();
      } catch (error) {
        controller.error(error);
      }
      await handle.close();
    },
    cancel: () => handle.close(),
  });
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
