import { expect, test } from "bun:test";
import type { Monaco } from "../files/monaco.ts";
import { parseUri, toEditorPosition, toEditorRange, toLabel, toTextPosition, toUri } from "./places.ts";

/** Only what makes an address, as the editor needs a browser. */
const monaco = { Uri: { from: (parts: { scheme: string; path: string }) => parts } } as unknown as Monaco;

test("the address of a file tells its session and where it is", () => {
  for (const [file, scheme, path, label] of [
    [{ path: "src/a b.ts" }, "file", "/session-12/src/a b.ts", "src/a b.ts"],
    [{ external: "/usr/lib/a.pyi" }, "external", "/session-12/usr/lib/a.pyi", "/usr/lib/a.pyi"],
  ] as const) {
    const uri = toUri(monaco, "session-12", file);
    expect(uri).toMatchObject({ scheme, path });
    expect(parseUri(uri)).toEqual({ session: "session-12", file });
    expect(toLabel(uri)).toBe(label);
  }
});

test("other addresses are not those of files", () => {
  for (const [scheme, path] of [
    ["file", "/session-1:buffer-a"],
    ["file", "/session-1"],
    ["file", "/session-0/a"],
    ["file", "/other/a"],
    ["https", "/session-1/a"],
  ] as const) {
    expect(parseUri({ scheme, path })).toBeUndefined();
  }
});

test("the directory of a file has a label too, also the worktree and the root", () => {
  expect(toLabel({ scheme: "file", path: "/session-1/src" })).toBe("src");
  expect(toLabel({ scheme: "file", path: "/session-1" })).toBe("");
  expect(toLabel({ scheme: "external", path: "/session-1" })).toBe("/");
});

test("the editor counts lines and columns from 1", () => {
  const position = { line: 0, character: 3 };
  expect(toEditorPosition(position)).toEqual({ lineNumber: 1, column: 4 });
  expect(toTextPosition(toEditorPosition(position))).toEqual(position);
  expect(toEditorRange({ start: position, end: { line: 2, character: 0 } })).toEqual({
    startLineNumber: 1,
    startColumn: 4,
    endLineNumber: 3,
    endColumn: 1,
  });
});
