import { isUtf8 } from "node:buffer";
import { constants } from "node:fs";
import { access, readFile, stat, writeFile } from "node:fs/promises";
import { isDeepStrictEqual } from "node:util";
import { applyUpdate, Doc, encodeStateAsUpdate, encodeStateVector, mergeUpdates } from "yjs";
import { FILE_TEXT } from "./file-text.ts";
import { createQueue } from "./queue.ts";
import { findEdits } from "./text-edits.ts";

/** What there is to know about a file besides its text, which is in its document. */
export type FileStatus = {
  /** Tells the document from another one for the same file. */
  id: string;
} & (
  | {
      /** Why the text does not show. */
      error: string;
      /** Changes with the file, for what shows it in another way, such as an image. */
      version: string;
    }
  | {
      /** For a file that cannot be saved. */
      readOnly?: true;
      /** Why the last changes are not in the file. */
      saveError?: string;
    }
);

/** What those that have a file open get to know about it. Each message has one of the two. */
export type FileMessage =
  | FileStatus
  | {
      /** Its text in the last commit, or null if that does not have it. */
      committed: string | null;
    };

/** What is kept of a file while no browser has it open, and when the server stops. */
export interface StoredFile {
  id: string;
  /** The whole document, as one Yjs update. */
  state: Uint8Array;
  /** The part of it that is in the file. Null if that is all of it. */
  diskState: Uint8Array | null;
}

interface SharedFileOptions {
  /** The document that the browsers have. Its text has lines that end with "\n", whatever they end with in the file. */
  shared: Doc;
  stored: StoredFile | undefined;
  store: (file: StoredFile) => void;
  onStatus: (status: FileStatus) => void;
  /** Called at first, and each time that this changes: whether there is text that is not in the file yet. */
  onUnsaved: (isUnsaved: boolean) => void;
}

/** How a text is written in its file, which stays the same when it changes. */
interface Format {
  bom: boolean;
  lineEnd: "\n" | "\r\n";
}

/** In milliseconds. This is how long it can take until a change to the file shows. */
const READ_INTERVAL = 200;

/** In milliseconds. The text is saved once nobody has changed it for this long. The tests set a shorter time. */
const SAVE_DELAY = 7000;

/** In milliseconds. After the file has moved, this is how long it can take until everyone has it in its new place. */
const MOVE_DELAY = 2000;

/** In bytes. The editor gets slow with larger files. */
export const MAX_SIZE = 10 * 1024 * 1024;

/** Git also looks at this many bytes to tell whether a file is text. */
const SAMPLE_SIZE = 8000;

const BOM = "\uFEFF";
const UNREADABLE = { error: "The server could not read this file" };

/** Whether this is the path of something in a worktree, from there, and not a way out of it or what Git keeps there. */
export function isWorktreePath(path: string) {
  return path.split("/").every((name) => !["", ".", "..", ".git"].includes(name));
}

/**
 * Keeps a file and its document the same, for as long as it is not stopped. The disk is one more that works on the
 * document, with a copy of its own. It is offline most of the time: when the file has another text than that copy, the
 * change is made in the copy, and Yjs puts the two together. When the text is saved, the copy gets all that is new.
 */
export async function openFile(
  file: string,
  { shared, stored, store, onStatus, onUnsaved }: SharedFileOptions,
) {
  const id = stored?.id ?? crypto.randomUUID();
  const disk = new Doc();
  if (stored) {
    applyUpdate(shared, stored.state);
    applyUpdate(disk, stored.diskState ?? stored.state);
  }
  const isSaved = () => toText(shared) === toText(disk);

  let format: Format = { bom: false, lineEnd: "\n" };
  /** Changes with whatever happens to the file. */
  let stamp: string | undefined;
  let stopped = false;
  /** The file is left alone until then, as it has moved. */
  let movedUntil = 0;
  const isLeft = () => stopped || Date.now() < movedUntil;

  let isUnsaved: boolean | undefined;
  const setUnsaved = (now: boolean) => {
    if (now === isUnsaved) return;
    isUnsaved = now;
    onUnsaved(now);
  };

  let status: FileStatus | undefined;
  let state: { error: string; version: string } | { readOnly?: true } = { ...UNREADABLE, version: "" };
  let saveError: string | undefined;
  const updateStatus = () => {
    const now = { id, ...state, ...(saveError === undefined || "error" in state ? {} : { saveError }) };
    if (isDeepStrictEqual(status, now)) return;
    status = now;
    onStatus(now);
  };

  /** The disk is back, with this text in the file. */
  const receive = (text: string) => {
    const before = toText(disk);
    if (text === before) return;
    if (text === toText(shared)) {
      // The server stopped after it had saved this, and before it could tell the disk.
      const all = encodeStateAsUpdate(shared);
      applyUpdate(disk, all);
      store({ id, state: all, diskState: null });
      return;
    }
    disk.transact(() => {
      const target = disk.getText(FILE_TEXT);
      // From the end, so that the places of the others stay the same.
      for (const { index, remove, insert } of findEdits(before, text).reverse()) {
        target.delete(index, remove);
        target.insert(index, insert);
      }
    });
    const update = encodeStateAsUpdate(disk, encodeStateVector(shared));
    // Before a browser gets it. If the server stopped in between, it would make the same change again after that, and
    // the browser would bring back the first one.
    const all = mergeUpdates([encodeStateAsUpdate(shared), update]);
    store({ id, state: all, diskState: encodeStateAsUpdate(disk) });
    applyUpdate(shared, update, disk);
  };

  const read = async () => {
    if (isLeft()) return;
    // This comes before the file is read, so that no change after that goes unseen.
    const { stamp: stampNow, size } = await readStamp(file);
    if (stampNow === stamp) return;
    const now = size === undefined ? UNREADABLE : await readText(file, size);
    if (stopped) return;
    stamp = stampNow;
    if ("error" in now) {
      state = { ...now, version: stampNow };
      // There is nowhere to save it.
      setUnsaved(false);
    } else {
      format = now.format;
      state = now.readOnly ? { readOnly: true } : {};
      receive(now.text);
      setUnsaved(!isSaved());
      if (isUnsaved) saveSoon();
    }
    updateStatus();
  };

  const write = async () => {
    await read();
    if (isLeft() || "error" in state) return;
    const text = toText(shared);
    if (text === toText(disk)) {
      saveError = undefined;
    } else if (!(await writeText(text, state.readOnly))) {
      saveError = "The server could not save this file";
    } else {
      saveError = undefined;
      await read();
    }
    setUnsaved(!isSaved());
    updateStatus();
  };

  /** Returns whether it worked. */
  const writeText = async (text: string, readOnly = false) => {
    const all = encodeStateAsUpdate(shared);
    // If the server stops after this, it can still tell what in the file is from here. If it does not work, the text is
    // still there when the file opens again.
    store({ id, state: all, diskState: encodeStateAsUpdate(disk) });
    if (readOnly) return false;
    try {
      // Not with a new file in its place, as that would lose a link, and who can read it.
      await writeFile(file, encode(text, format));
    } catch {
      // There may be a part of the text in the file now, which is not a change of someone else.
      stamp = (await readStamp(file)).stamp;
      return false;
    }
    applyUpdate(disk, all);
    store({ id, state: all, diskState: null });
    return true;
  };

  // What reads or writes the file waits until the one before is done.
  const inTurn = createQueue();

  let saveTimer: ReturnType<typeof setTimeout> | undefined;
  const save = () => {
    clearTimeout(saveTimer);
    return inTurn(write);
  };
  const saveSoon = () => {
    clearTimeout(saveTimer);
    if (!stopped) saveTimer = setTimeout(save, Number(process.env.SAVE_DELAY ?? SAVE_DELAY));
  };

  let readTimer: ReturnType<typeof setTimeout> | undefined;
  // It looks again and again, as a watcher would lose a file that is replaced, that is behind a link, or whose
  // directory goes and comes back.
  const readAgain = async () => {
    await inTurn(read);
    if (!stopped) readTimer = setTimeout(readAgain, READ_INTERVAL);
  };
  await readAgain();

  /** Saves the text, and leaves the file alone until a task is done. */
  const hold = <T>(task: () => Promise<T>) =>
    inTurn(async () => {
      await write();
      return task();
    });

  shared.on("update", (_, origin) => {
    if (origin !== disk) setUnsaved(true);
    saveSoon();
  });

  return {
    status: () => status,
    /** Saves the text right away. It stays in the document if that does not work. */
    save,
    hold,
    /** Saves the text, and then moves or deletes the file with a function that returns whether that worked. */
    move: (rename: () => Promise<boolean>) =>
      hold(async () => {
        const isMoved = await rename();
        if (isMoved) movedUntil = Date.now() + MOVE_DELAY;
        return isMoved;
      }),
    stop: () => {
      stopped = true;
      clearTimeout(saveTimer);
      clearTimeout(readTimer);
      disk.destroy();
    },
  };
}

function toText(doc: Doc) {
  return doc.getText(FILE_TEXT).toString();
}

/** Something that is not a file has no size, as it may never end. */
async function readStamp(file: string) {
  const stats = await stat(file, { bigint: true }).catch(() => undefined);
  if (!stats) return { stamp: "" };
  // The time also changes with who can read or write the file.
  const stamp = [stats.dev, stats.ino, stats.size, stats.ctimeNs].join();
  return { stamp, size: stats.isFile() ? Number(stats.size) : undefined };
}

async function readText(file: string, size: number) {
  if (size > MAX_SIZE) return { error: "This file is too large to show" };
  try {
    const bytes = await readFile(file);
    if (!isText(bytes)) return { error: "This file is not text" };
    // Other encodings show as well as they can, but would not survive a change.
    return { ...decode(bytes), readOnly: !isUtf8(bytes) || !(await isWritable(file)) };
  } catch {
    return UNREADABLE;
  }
}

async function isWritable(file: string) {
  return access(file, constants.W_OK).then(
    () => true,
    () => false,
  );
}

export function isText(bytes: Uint8Array) {
  return !bytes.subarray(0, SAMPLE_SIZE).includes(0);
}

export function decode(bytes: Uint8Array): { text: string; format: Format } {
  const raw = new TextDecoder("utf-8", { ignoreBOM: true }).decode(bytes);
  const bom = raw.startsWith(BOM);
  const text = bom ? raw.slice(BOM.length) : raw;
  // In a file with both, the one that most lines have.
  const count = (lineEnd: RegExp) => text.match(lineEnd)?.length ?? 0;
  const lineEnd = count(/\r\n/g) * 2 > count(/\n/g) ? "\r\n" : "\n";
  return { text: text.replace(/\r\n?/g, "\n"), format: { bom, lineEnd } };
}

function encode(text: string, { bom, lineEnd }: Format) {
  return (bom ? BOM : "") + (lineEnd === "\n" ? text : text.replaceAll("\n", lineEnd));
}
