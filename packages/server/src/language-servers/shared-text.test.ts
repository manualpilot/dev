import { expect, test } from "bun:test";
import { applyUpdate, Doc, encodeStateAsUpdate, encodeStateVector } from "yjs";
import { FILE_TEXT } from "../file-text.ts";
import { LineIndex, movePosition } from "./positions.ts";
import type { ContentChange, Position } from "./protocol.ts";
import { FollowedText } from "./shared-text.ts";

/** Makes the changes as a language server would, one after the other. */
function applyChanges(text: string, changes: readonly ContentChange[]) {
  return changes.reduce((now, { range, text }) => {
    if (!range) return text;
    const { start, end } = new LineIndex(now).toOffsets(range);
    return now.slice(0, start) + text + now.slice(end);
  }, text);
}

function createDoc(text: string) {
  const doc = new Doc();
  doc.getText(FILE_TEXT).insert(0, text);
  return doc;
}

test("a position is counted in lines and characters of UTF-16", () => {
  const lines = new LineIndex("ab\n😀c\n\nd");
  for (const [offset, line, character] of [
    [0, 0, 0],
    [2, 0, 2],
    [3, 1, 0],
    [5, 1, 2],
    [6, 1, 3],
    [7, 2, 0],
    [8, 3, 0],
    [9, 3, 1],
  ] as const) {
    expect(lines.toPosition(offset)).toEqual({ line, character });
    expect(lines.toOffset({ line, character })).toBe(offset);
  }
});

test("a position that is not in the text is at the end of its line, or of the text", () => {
  const lines = new LineIndex("ab\ncd");
  expect(lines.toOffset({ line: 0, character: 99 })).toBe(2);
  expect(lines.toOffset({ line: 9, character: 0 })).toBe(5);
  expect(lines.toPosition(99)).toEqual({ line: 1, character: 2 });
  const [start, end] = [
    { line: 1, character: 1 },
    { line: 0, character: 0 },
  ];
  expect(lines.toOffsets({ start, end })).toEqual({ start: 4, end: 4 });
});

test("the changes of several people at the same time give a server the same text", () => {
  // The same ones each time, so that a mistake can be found.
  let seed = 7;
  const random = (limit: number) => {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    return Math.floor((seed / 2147483648) * limit);
  };
  const pieces = ["a", "\n", "word ", "😀", "é", "\n\n", "x😀y", ""];
  const docs = [createDoc("one\ntwo 😀 three\nfour"), new Doc(), new Doc()];
  const [first = new Doc()] = docs;
  const sync = () => {
    for (const from of docs)
      for (const to of docs) if (from !== to) applyUpdate(to, encodeStateAsUpdate(from));
  };
  sync();
  let server = first.getText(FILE_TEXT).toString();
  const followed = new FollowedText(first, (changes) => {
    server = applyChanges(server, changes);
  });
  for (let round = 0; round < 400; round++) {
    for (const doc of docs) {
      const text = doc.getText(FILE_TEXT);
      doc.transact(() => {
        for (let count = random(3); count >= 0; count--) {
          const index = random(text.length + 1);
          // That can also be half of an emoji.
          text.delete(index, random(Math.min(text.length - index, 6) + 1));
          text.insert(Math.min(index, text.length), pieces[random(pieces.length)] ?? "");
        }
      });
    }
    sync();
    expect(server).toBe(first.getText(FILE_TEXT).toString());
    expect(followed.text).toBe(server);
  }
  expect(followed.version).toBeGreaterThan(400);
});

test("a part of an older version is found in the one now", () => {
  const doc = createDoc("one two three");
  const text = doc.getText(FILE_TEXT);
  const followed = new FollowedText(doc, () => {});
  const { version } = followed;
  const two = { start: { line: 0, character: 4 }, end: { line: 0, character: 7 } };
  const read = () => {
    const range = followed.toCurrent(two, version);
    if (!range) return;
    const { start, end } = followed.lines.toOffsets(range);
    return followed.text.slice(start, end);
  };
  text.insert(0, "zero\n");
  expect(read()).toBe("two");
  // Right next to it, on both sides.
  text.insert(9, "[");
  text.insert(13, "]");
  expect(followed.text).toBe("zero\none [two] three");
  expect(read()).toBe("two");
  text.insert(11, "\n");
  expect(read()).toBe("t\nwo");
  text.delete(0, 8);
  expect(read()).toBe("t\nwo");
  for (let count = 0; count < 200; count++) text.insert(0, "x");
  expect(read()).toBeUndefined();
  expect(followed.toCurrent(two, followed.version + 1)).toBeUndefined();
});

test.each([
  // A text in the place of another.
  ["before it", [0, 1], [0, 2], [0, 4], "x", [0, 1]],
  ["after it, in the same line", [0, 6], [0, 2], [0, 4], "xyz", [0, 7]],
  ["after it, with new lines", [0, 6], [0, 2], [0, 4], "x\nyz", [1, 4]],
  ["after lines that are gone", [3, 2], [1, 1], [3, 0], "", [1, 3]],
  ["in a later line", [5, 2], [1, 1], [3, 0], "x\n", [4, 2]],
  ["in what is gone", [0, 3], [0, 2], [0, 4], "xyz", [0, 5]],
] as const)("a position %s moves along", (_, at, from, to, text, expected) => {
  const toPosition = ([line, character]: readonly [number, number]): Position => ({ line, character });
  const range = { start: toPosition(from), end: toPosition(to) };
  for (const isEnd of [true, false])
    expect(movePosition(toPosition(at), { range, text }, isEnd)).toEqual(toPosition(expected));
});

test("a place that was sent stays right while others change the text", () => {
  const doc = createDoc("one two three");
  const followed = new FollowedText(doc, () => {});
  const range = { start: { line: 0, character: 4 }, end: { line: 0, character: 7 } };
  const shared = followed.toSharedRange(range, followed.version);
  if (!shared) throw new Error("there is no place");
  doc.getText(FILE_TEXT).insert(7, "!");
  doc.getText(FILE_TEXT).insert(0, "zero ");
  expect(followed.fromShared(shared.start)).toBe(9);
  expect(followed.fromShared(shared.end)).toBe(12);
  expect(followed.fromShared("this is not one")).toBeUndefined();
  followed.apply([{ ...shared, text: "2" }]);
  expect(followed.text).toBe("zero one 2! three");
});

test("a question waits for the changes that were made before it", async () => {
  const [window, server] = [createDoc("a"), new Doc()];
  const followed = new FollowedText(server, () => {});
  const state = Buffer.from(encodeStateVector(window)).toString("base64");
  const { signal } = new AbortController();
  const waiting = followed.waitFor(state, signal);
  let isDone = false;
  waiting.then(() => {
    isDone = true;
  });
  await Bun.sleep(5);
  expect(isDone).toBe(false);
  applyUpdate(server, encodeStateAsUpdate(window));
  expect(await waiting).toBe(true);
  expect(await followed.waitFor(state, signal)).toBe(true);
  expect(await followed.waitFor("x", signal)).toBe(false);

  window.getText(FILE_TEXT).insert(0, "b");
  const later = Buffer.from(encodeStateVector(window)).toString("base64");
  const controller = new AbortController();
  const given = followed.waitFor(later, controller.signal);
  controller.abort();
  expect(await given).toBe(false);
});
