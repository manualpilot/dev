import { expect, test } from "bun:test";
import {
  createBufferId,
  isBufferId,
  nameBuffer,
  toExternalPath,
  toExternalViewId,
  toFilePath,
  toFileViewId,
  toTextName,
} from "./file-views.ts";

test("the id of a view has the path of its file, and no spaces", () => {
  for (const path of ["a", "src/web/app.tsx", "Docs/a, b?.md", "100%/ä:b"]) {
    const id = toFileViewId(path);
    expect(id).not.toMatch(/\s/);
    expect(toFilePath(id)).toBe(path);
  }
  expect(toFilePath("terminal-1")).toBeUndefined();
});

test("a buffer has an id of its own, and the local time in its name", () => {
  const [one, two] = [createBufferId(), createBufferId()];
  expect(one).not.toBe(two);
  // The server takes no other.
  expect(one).toMatch(/^buffer-\w+$/);
  expect(isBufferId(one)).toBe(true);
  expect(toFilePath(one)).toBeUndefined();
  expect(isBufferId(toFileViewId("buffer-1"))).toBe(false);
  expect(nameBuffer(new Date(2026, 0, 2, 3, 4, 5))).toBe("Buffer_2026-01-02_03:04:05");
  expect(nameBuffer(new Date(2026, 11, 28, 23, 59, 59, 999))).toBe("Buffer_2026-12-28_23:59:59");
});

test("the views with a text have a document for it", () => {
  expect(toTextName("session-1", toFileViewId("src/a b"))).toBe("session-1/src/a b");
  expect(toTextName("session-1", "buffer-a1")).toBe("session-1:buffer-a1");
  expect(toTextName("session-1", "terminal-1")).toBeUndefined();
});

test("a file outside of the worktree has a view too, which is not that of one in there", () => {
  const id = toExternalViewId("/usr/lib/a b.d.ts");
  expect(id).not.toMatch(/\s/);
  expect(toExternalPath(id)).toBe("/usr/lib/a b.d.ts");
  expect(toFilePath(id)).toBeUndefined();
  expect(toExternalPath(toFileViewId("external:a"))).toBeUndefined();
  expect(toTextName("session-1", id)).toBe("session-1:external:/usr/lib/a b.d.ts");
});
