import { expect, test } from "bun:test";
import { Doc } from "yjs";
import { FILE_TEXT } from "../file-text.ts";
import {
  removeImages,
  toActions,
  toCompletionItems,
  toCompletions,
  toFileEdits,
  toFileProblem,
  toHover,
  toOffsetEdits,
  toPlaces,
  toSymbols,
} from "./answers.ts";
import type { Diagnostic, Range } from "./protocol.ts";
import { FollowedText } from "./shared-text.ts";

const toRange = (line: number, start: number, end: number): Range => ({
  start: { line, character: start },
  end: { line, character: end },
});

test.each([
  ["![a](https://example.com/a.png)", "!\u200B[a](https://example.com/a.png)"],
  ["![a][b]\n\n[b]: https://example.com/a.png", "!\u200B[a][b]\n\n[b]: https://example.com/a.png"],
  ["![b]\n\n[b]: https://example.com/a.png", "!\u200B[b]\n\n[b]: https://example.com/a.png"],
  ["`x` ![a [b] c](d) `y`", "`x` !\u200B[a [b] c](d) `y`"],
])("the image %j cannot load", (markdown, expected) => {
  expect(removeImages(markdown)).toBe(expected);
});

test.each(["let v = vec![1, 2];", "a link [b](c) before vec![1]", "nothing!"])(
  "%j stays as it is without one",
  (markdown) => expect(removeImages(markdown)).toBe(markdown),
);

test("a hover can have several parts of different kinds", () => {
  const range = toRange(1, 2, 3);
  expect(toHover({ contents: { kind: "markdown", value: "**a**" }, range })).toEqual({
    text: "**a**",
    range,
  });
  expect(toHover({ contents: [{ language: "ts", value: "a ``` b" }, "c"] })?.text).toBe(
    "````ts\na ``` b\n````\n\n---\n\nc",
  );
  expect(toHover({ contents: { kind: "plaintext", value: "a *b* <c>\nd" } })?.text).toBe(
    "a \\*b\\* \\<c\\>  \nd",
  );
  expect(toHover(null)).toBeNull();
  expect(toHover({ contents: [] })).toBeNull();
  expect(toHover({ contents: { kind: "markdown", value: "" } })).toBeNull();
});

test("only what is in the line of the cursor is replaced, and what is as usual is left out", () => {
  const list = {
    isIncomplete: true,
    itemDefaults: { editRange: toRange(3, 4, 6), insertTextFormat: 2, data: "d" },
    items: [
      { label: "plain", sortText: "plain" },
      { label: "call", kind: 3, textEditText: "call($0)", labelDetails: { detail: "()" } },
      {
        label: "both",
        insertTextFormat: 1,
        textEdit: { newText: "both", insert: toRange(3, 2, 6), replace: toRange(3, 2, 9) },
        tags: [1],
      },
      { label: "far", textEdit: { newText: "far", range: toRange(1, 0, 1) }, preselect: true },
    ],
  };
  const items = toCompletionItems(list);
  expect(items.items[0]).toMatchObject({ data: "d", insertTextFormat: 2 });
  expect(toCompletions("id", items, { line: 3, character: 6 })).toEqual({
    list: "id",
    isIncomplete: true,
    items: [
      { label: "plain", isSnippet: true, before: 2, after: 0 },
      { label: "call", kind: 3, detail: "()", insert: "call($0)", isSnippet: true, before: 2, after: 0 },
      { label: "both", before: 4, after: 3, isDeprecated: true },
      { label: "far", isSnippet: true, isPreselected: true },
    ],
  });
  expect(toCompletionItems(null)).toEqual({ isIncomplete: false, items: [] });
  expect(toCompletionItems([{ label: "a" }]).items).toEqual([{ label: "a" }]);
});

test("a problem has only what is known, and its links lead to the web", () => {
  const doc = new Doc();
  doc.getText(FILE_TEXT).insert(0, "one two");
  const text = new FollowedText(doc, () => {});
  const toReference = (uri: string) => (uri === "file:///a" ? { path: "a" } : undefined);
  const diagnostic: Diagnostic = {
    range: toRange(0, 4, 7),
    severity: 2,
    code: 12,
    codeDescription: { href: "https://example.com" },
    source: "s",
    message: "m",
    tags: [1, 2],
    relatedInformation: [
      { location: { uri: "file:///a", range: toRange(1, 1, 1) }, message: "here" },
      { location: { uri: "other:a", range: toRange(1, 1, 1) }, message: "there" },
    ],
  };
  const problem = toFileProblem(diagnostic, text, 1, toReference);
  expect([problem?.start, problem?.end].map((place) => text.fromShared(place ?? ""))).toEqual([4, 7]);
  expect(problem).toMatchObject({
    severity: 2,
    code: "12",
    link: "https://example.com",
    source: "s",
    message: "m",
    isUnnecessary: true,
    isDeprecated: true,
    related: [{ place: { file: { path: "a" }, range: toRange(1, 1, 1) }, message: "here" }],
  });
  const bad = { ...diagnostic, codeDescription: { href: "command:x" } };
  expect(toFileProblem(bad, text, 1, toReference)).not.toHaveProperty("link");
  expect(toFileProblem({ range: {} as Range, message: "m" }, text, 1, toReference)).toBeUndefined();
  expect(toFileProblem(diagnostic, text, 99, toReference)).toBeUndefined();
});

test("places come in several forms, and only those in files count", () => {
  const toReference = (uri: string) => (uri.startsWith("file:") ? { external: uri.slice(7) } : undefined);
  const [range, other] = [toRange(1, 2, 3), toRange(0, 0, 9)];
  const expected = [{ file: { external: "/a" }, range }];
  expect(toPlaces({ uri: "file:///a", range }, toReference)).toEqual(expected);
  const link = { targetUri: "file:///a", targetRange: other, targetSelectionRange: range };
  expect(toPlaces([link, { uri: "x:/a", range }], toReference)).toEqual(expected);
  expect(toPlaces(null, toReference)).toEqual([]);
});

test("symbols can be a tree or a list", () => {
  const range = toRange(1, 0, 5);
  const child = { name: "b", kind: 6, range, selectionRange: range };
  const tree = [{ name: "a", kind: 5, detail: "d", range, selectionRange: range, children: [child] }];
  const common = { detail: "", range, selection: range, children: [] };
  const b = { ...common, name: "b", kind: 6 };
  expect(toSymbols(tree)).toEqual([{ ...b, name: "a", kind: 5, detail: "d", children: [b] }]);
  const list = [{ name: "b", kind: 6, containerName: "a", location: { uri: "file:///a", range } }];
  expect(toSymbols(list)).toEqual([{ ...b, detail: "a" }]);
});

test("an action can also be only a command, and those that cannot run now are left out", () => {
  const command = { title: "Run", command: "x", arguments: [1] };
  const action = { title: "Fix", command: { title: "Run", command: "y" } };
  const disabled = { title: "No", disabled: { reason: "r" } };
  expect(toActions([command, action, disabled])).toEqual([{ title: "Run", command }, action]);
});

test("the edits of a server come in two forms, and it cannot move files", () => {
  const edits = [{ range: toRange(0, 0, 1), newText: "x" }];
  expect([...toFileEdits([{ changes: { "file:///a": edits } }])]).toEqual([
    ["file:///a", { edits, version: undefined }],
  ]);
  const textDocument = { uri: "file:///a", version: 3 };
  const change = { textDocument, edits };
  expect([...toFileEdits([{ documentChanges: [change, change] }])]).toEqual([
    ["file:///a", { edits: [...edits, ...edits], version: 3 }],
  ]);
  expect(() => toFileEdits([{ documentChanges: [{ kind: "rename" }] }])).toThrow("move or delete files");
  const wrong = [{ range: {} as Range, newText: "x" }];
  expect(() => toFileEdits([{ changes: { "file:///a": wrong } }])).toThrow("not there");
});

test("edits are made from the end, and those in one place stay in their order", () => {
  const apply = (edits: ReturnType<typeof toOffsetEdits>, text: string) =>
    edits.reduce((now, { start, end, text }) => now.slice(0, start) + text + now.slice(end), text);
  const text = "one two\nthree";
  const edits = [
    { range: toRange(0, 0, 3), newText: "1" },
    { range: toRange(1, 0, 0), newText: "a\r\n" },
    { range: toRange(1, 0, 0), newText: "b" },
    { range: toRange(0, 4, 7), newText: "2" },
  ];
  expect(apply(toOffsetEdits(edits, text), text)).toBe("1 2\na\nbthree");
  const overlapping = [
    { range: toRange(0, 0, 3), newText: "1" },
    { range: toRange(0, 2, 5), newText: "2" },
  ];
  expect(() => toOffsetEdits(overlapping, text)).toThrow("twice");
});
