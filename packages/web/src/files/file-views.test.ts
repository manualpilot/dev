import { expect, test } from "bun:test";
import { toFilePath, toFileViewId } from "./file-views.ts";

test("the id of a view has the path of its file, and no spaces", () => {
  for (const path of ["a", "src/web/app.tsx", "Docs/a, b?.md", "100%/ä:b"]) {
    const id = toFileViewId(path);
    expect(id).not.toMatch(/\s/);
    expect(toFilePath(id)).toBe(path);
  }
  expect(toFilePath("terminal-1")).toBeUndefined();
});
