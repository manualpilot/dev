import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  truncateSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { applyUpdate, Doc, encodeStateAsUpdate, encodeStateVector } from "yjs";
import { anyFile } from "./file-access.ts";
import { FILE_TEXT } from "./file-text.ts";
import { type FileStatus, isWorktreePath, openFile, type StoredFile } from "./shared-file.ts";
import { createTemporaryDirectory } from "./test-repository.ts";

process.env.SAVE_DELAY = "500";

const UNREADABLE = "The server could not read this file";
/** Longer than it takes to notice a change, or to save one. */
const PAUSE = 800;
const isSuperuser = process.getuid?.() === 0;

let root: string;
let file: string;
let shared: Doc;
/** All that was ever stored, the last one at the end. */
let stored: StoredFile[];
let statuses: FileStatus[];
/** Whether there was text to save, each time that this changed. */
let unsaved: boolean[];
let opened: Awaited<ReturnType<typeof openFile>> | undefined;

beforeEach(() => {
  root = createTemporaryDirectory();
  mkdirSync(join(root, "src"));
  file = join(root, "src/file");
  writeFileSync(file, "one\ntwo\nthree\n");
  stored = [];
  statuses = [];
  unsaved = [];
});

afterEach(() => {
  opened?.stop();
  opened = undefined;
  rmSync(root, { recursive: true });
});

/** Opens the file as after a start of the server, with what was stored before that. */
async function start({
  path = file,
  from = stored.at(-1) ?? null,
}: {
  path?: string;
  from?: StoredFile | null;
} = {}) {
  opened?.stop();
  shared = new Doc();
  // A save can still end after its test, once the text is on the disk. What it stores is not for the next test.
  const own = { stored, statuses, unsaved };
  opened = await openFile(path, {
    access: anyFile,
    shared,
    stored: from ?? undefined,
    store: (now) => own.stored.push(now),
    onStatus: (status) => own.statuses.push(status),
    onUnsaved: (isUnsaved) => own.unsaved.push(isUnsaved),
  });
}

/** A browser that has the document, and may be offline. */
function createBrowser() {
  const doc = new Doc();
  const browser = {
    text: doc.getText(FILE_TEXT),
    /** Gives each what the other one does not have yet. */
    sync: () => {
      applyUpdate(shared, encodeStateAsUpdate(doc, encodeStateVector(shared)));
      applyUpdate(doc, encodeStateAsUpdate(shared, encodeStateVector(doc)));
    },
  };
  browser.sync();
  return browser;
}

function readText() {
  return shared.getText(FILE_TEXT).toString();
}

function readDisk(path = file) {
  return readFileSync(path, "utf8");
}

async function until(check: () => boolean) {
  const end = Date.now() + 3000;
  while (!check() && Date.now() < end) await Bun.sleep(5);
}

async function expectText(text: string) {
  await until(() => readText() === text);
  expect(readText()).toBe(text);
}

async function expectDisk(text: string) {
  await until(() => readDisk() === text);
  expect(readDisk()).toBe(text);
}

async function expectStatus(status: object) {
  const version = "error" in status ? { version: expect.any(String) } : {};
  const expected = { id: expect.any(String), ...version, ...status };
  await until(() => {
    const { id: _, version, ...now } = { id: "", version: "", ...statuses.at(-1) };
    return Bun.deepEquals(now, status);
  });
  expect(opened?.status()).toEqual(expected as FileStatus);
  expect(statuses.at(-1)).toEqual(expected as FileStatus);
}

describe("the text of the document", () => {
  test("is that of the file as soon as it is open, and each time that the file changes", async () => {
    await start();
    expect(readText()).toBe("one\ntwo\nthree\n");
    await expectStatus({});
    // It is as long as before.
    writeFileSync(file, "one\nTWO\nthree\n");
    await expectText("one\nTWO\nthree\n");
    writeFileSync(file, "");
    await expectText("");
  });

  test("follows a file that is replaced, or that goes with its directory and comes back", async () => {
    await start();
    // This is how many editors save a file.
    writeFileSync(join(root, "temporary"), "two");
    renameSync(join(root, "temporary"), file);
    await expectText("two");
    rmSync(join(root, "src"), { recursive: true });
    await expectStatus({ error: UNREADABLE });
    mkdirSync(join(root, "src"));
    writeFileSync(file, "three");
    await expectText("three");
    await expectStatus({});
  });

  test("is not there for what is not text, too large, not a file, or never ends", async () => {
    writeFileSync(file, new Uint8Array([137, 80, 78, 71, 0, 1]));
    await start();
    await expectStatus({ error: "This file is not text" });
    writeFileSync(file, "a");
    await expectText("a");
    truncateSync(file, 10 * 1024 * 1024 + 1);
    await expectStatus({ error: "This file is too large to show" });
    for (const path of [join(root, "src"), join(root, "pipe"), join(root, "nope")]) {
      if (path.endsWith("pipe")) execFileSync("mkfifo", [path]);
      await start({ path, from: null });
      await expectStatus({ error: UNREADABLE });
    }
  });
});

test("the status of a file that is not text has another version after each change", async () => {
  const readVersion = () => {
    const status = opened?.status();
    return status && "version" in status ? status.version : undefined;
  };
  writeFileSync(file, new Uint8Array([0, 1]));
  await start();
  const first = readVersion();
  expect(first).toBeString();
  await Bun.sleep(PAUSE);
  expect(statuses).toHaveLength(1);
  // It is as long as before.
  writeFileSync(file, new Uint8Array([0, 2]));
  await until(() => statuses.length > 1);
  expect(readVersion()).toBeString();
  expect(readVersion()).not.toBe(first);
});

describe("what a browser changes", () => {
  test("is in the file after a while, or right away if that is asked for", async () => {
    await start();
    const { text, sync } = createBrowser();
    text.insert(0, "zero\n");
    sync();
    await Bun.sleep(100);
    expect(readDisk()).toBe("one\ntwo\nthree\n");
    await expectDisk("zero\none\ntwo\nthree\n");
    text.delete(0, 5);
    sync();
    await opened?.save();
    expect(readDisk()).toBe("one\ntwo\nthree\n");
  });

  test("goes together with a change to the file, also in the same line", async () => {
    await start();
    const { text, sync } = createBrowser();
    text.insert("one\n".length, "mine ");
    text.insert(text.length, "four\n");
    sync();
    writeFileSync(file, "ONE\ntwo theirs\nthree\n");
    const merged = "ONE\nmine two theirs\nthree\nfour\n";
    await expectText(merged);
    await expectDisk(merged);
  });

  test("goes together with a change to the file that comes while it is offline", async () => {
    await start();
    const { text, sync } = createBrowser();
    text.insert(0, "zero\n");
    writeFileSync(file, "one\nthree\n");
    await expectText("one\nthree\n");
    sync();
    await expectDisk("zero\none\nthree\n");
    expect(text.toString()).toBe("zero\none\nthree\n");
  });

  test("leaves the line ends and the byte order mark as they are", async () => {
    writeFileSync(file, "\uFEFFa\r\nb\r\n");
    await start();
    expect(readText()).toBe("a\nb\n");
    shared.getText(FILE_TEXT).insert(4, "c\n");
    await opened?.save();
    expect(readDisk()).toBe("\uFEFFa\r\nb\r\nc\r\n");
    await Bun.sleep(PAUSE);
    expect(readText()).toBe("a\nb\nc\n");
  });

  test("goes through a link, and keeps the file with who can use it", async () => {
    chmodSync(file, 0o755);
    const { ino } = statSync(file);
    const link = join(root, "link");
    symlinkSync("src/file", link);
    await start({ path: link });
    shared.getText(FILE_TEXT).insert(0, "zero\n");
    await opened?.save();
    expect(readDisk()).toBe("zero\none\ntwo\nthree\n");
    expect(lstatSync(link).isSymbolicLink()).toBe(true);
    expect(statSync(file).ino).toBe(ino);
    expect(statSync(file).mode & 0o777).toBe(0o755);
  });

  test("does not bring back a file that is gone, but is there when it comes back", async () => {
    await start();
    shared.getText(FILE_TEXT).insert(0, "zero\n");
    unlinkSync(file);
    await opened?.save();
    expect(existsSync(file)).toBe(false);
    await expectStatus({ error: UNREADABLE });
    writeFileSync(file, "one\ntwo\n");
    await expectDisk("zero\none\ntwo\n");
  });

  test("is never in a file in another encoding, which it would break", async () => {
    const bytes = new Uint8Array([0x63, 0x61, 0x66, 0xe9]);
    writeFileSync(file, bytes);
    await start();
    expect(readText()).toBe("caf\uFFFD");
    await expectStatus({ readOnly: true });
    shared.getText(FILE_TEXT).insert(0, "a");
    await opened?.save();
    expect(readFileSync(file)).toEqual(Buffer.from(bytes));
  });

  // The superuser can write everything.
  test.skipIf(isSuperuser)("waits for a file that the server may not write", async () => {
    await start();
    chmodSync(file, 0o444);
    shared.getText(FILE_TEXT).insert(0, "zero\n");
    await opened?.save();
    await expectStatus({ readOnly: true, saveError: "The server could not save this file" });
    chmodSync(file, 0o644);
    await expectDisk("zero\none\ntwo\nthree\n");
    await expectStatus({});
  });

  test("does nothing to a file whose text stays the same", async () => {
    writeFileSync(file, "a\r\nb\n");
    await start();
    const { mtimeMs } = statSync(file);
    shared.getText(FILE_TEXT).insert(0, "x");
    shared.getText(FILE_TEXT).delete(0, 1);
    await opened?.save();
    await Bun.sleep(PAUSE);
    expect(statSync(file).mtimeMs).toBe(mtimeMs);
    expect(readDisk()).toBe("a\r\nb\n");
  });
});

describe("after a restart of the server", () => {
  test("a browser that still has the document does not bring the text a second time", async () => {
    await start();
    const { text, sync } = createBrowser();
    text.insert(0, "zero\n");
    sync();
    await opened?.save();
    // It was offline for this one.
    text.insert(text.length, "four\n");
    writeFileSync(file, "zero\none\nthree\n");
    await start();
    sync();
    expect(readText()).toBe("zero\none\nthree\nfour\n");
    expect(text.toString()).toBe(readText());
    await expectDisk("zero\none\nthree\nfour\n");
  });

  test("the text is right, whenever the server stopped", async () => {
    await start();
    const { text, sync } = createBrowser();
    text.insert(0, "zero\n");
    sync();
    writeFileSync(file, "one\ntwo\nTHREE\n");
    await opened?.save();
    const all = "zero\none\ntwo\nTHREE\n";
    expect(readDisk()).toBe(all);
    sync();
    const states = [...stored];
    // The start, the change of the file, and before and after the text was saved.
    expect(states).toHaveLength(4);

    // Each could be the last one that was stored, with the file as it was before that, or as it is after it.
    const texts = ["one\ntwo\nthree\n", "one\ntwo\nTHREE\n", all];
    for (const [step, disks] of [
      texts.slice(0, 1),
      texts.slice(1, 2),
      texts.slice(1),
      texts.slice(2),
    ].entries()) {
      for (const disk of disks) {
        writeFileSync(file, disk);
        await start({ from: states[step] });
        sync();
        expect(readText()).toBe(step === 0 ? "zero\none\ntwo\nTHREE\n" : all);
        await opened?.save();
        expect(readDisk()).toBe(all);
      }
    }
  });

  test("what was not saved yet is saved", async () => {
    await start();
    shared.getText(FILE_TEXT).insert(0, "zero\n");
    await opened?.save();
    // This is what was stored before the text was in the file.
    const from = stored.at(-2);
    expect(from?.diskState).not.toBeNull();
    writeFileSync(file, "one\ntwo\nthree\n");
    await start({ from });
    await expectDisk("zero\none\ntwo\nthree\n");
  });

  test("the document has the same id, and another one for another file", async () => {
    await start();
    const [first] = statuses;
    await start();
    expect(statuses.at(-1)).toEqual(first as FileStatus);
    await start({ from: null });
    expect(statuses.at(-1)?.id).not.toBe(first?.id);
  });
});

test("nothing happens after it is stopped", async () => {
  await start();
  const count = stored.length;
  shared.getText(FILE_TEXT).insert(0, "zero\n");
  opened?.stop();
  writeFileSync(file, "two");
  await Bun.sleep(PAUSE);
  expect(readDisk()).toBe("two");
  expect(readText()).toBe("zero\none\ntwo\nthree\n");
  expect(stored).toHaveLength(count);
});

test.each([
  ["a", true],
  ["src/a, b?.ts", true],
  [".github/..a", true],
  [".gitignore", true],
  ["", false],
  ["/etc/passwd", false],
  ["src/", false],
  ["../a", false],
  ["src/../../a", false],
  ["./a", false],
  [".git", false],
  [".git/hooks/pre-commit", false],
  ["nested/.git/config", false],
])("whether %j is the path of something in a worktree: %j", (path, expected) => {
  expect(isWorktreePath(path)).toBe(expected);
});

describe("text that is not in the file yet", () => {
  test("is there from when it is typed until it is saved, and not because the file changes", async () => {
    await start();
    writeFileSync(file, "two");
    await expectText("two");
    expect(unsaved).toEqual([false]);
    const { text, sync } = createBrowser();
    text.insert(3, "!");
    sync();
    expect(unsaved).toEqual([false, true]);
    await expectDisk("two!");
    await until(() => unsaved.length === 3);
    expect(unsaved).toEqual([false, true, false]);
  });

  test.skipIf(isSuperuser)("is still there when it cannot be saved, also after a restart", async () => {
    await start();
    chmodSync(file, 0o444);
    await expectStatus({ readOnly: true });
    const { text, sync } = createBrowser();
    text.insert(0, "zero\n");
    sync();
    await opened?.save();
    expect(unsaved).toEqual([false, true]);
    unsaved = [];
    await start();
    expect(unsaved).toEqual([true]);
    chmodSync(file, 0o644);
    await expectDisk("zero\none\ntwo\nthree\n");
  });

  test("is saved before the file moves, and nothing comes back in the old place", async () => {
    await start();
    const { text, sync } = createBrowser();
    text.insert(0, "zero\n");
    sync();
    const moved = join(root, "moved");
    const isMoved = await opened?.move(async () => {
      renameSync(file, moved);
      return true;
    });
    expect(isMoved).toBe(true);
    expect(readDisk(moved)).toBe("zero\none\ntwo\nthree\n");
    text.insert(0, "late");
    sync();
    await Bun.sleep(PAUSE);
    expect(existsSync(file)).toBe(false);
    // Those that have it open are going to its new place.
    expect(statuses).toHaveLength(1);
    await until(() => statuses.length === 2);
    await expectStatus({ error: UNREADABLE });
  });
});
