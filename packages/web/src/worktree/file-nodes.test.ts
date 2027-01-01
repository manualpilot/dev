import { expect, test } from "bun:test";
import type { FileNode, Files } from "@manualpilot/mp-dev-server/files";
import { mayShow, moveNode, removeNode } from "./file-nodes.ts";

const file = (path: string): FileNode => ({ name: path.replace(/.*\//, ""), path });
const directory = (path: string, children?: Files): FileNode => ({
  name: path.replace(/^(?:.*\/)?(.*)\/$/, "$1"),
  path,
  ...(children === undefined ? {} : { children }),
});

const FILES = [
  directory("docs/"),
  directory("src/", [directory("src/web/", [file("src/web/app.tsx")]), file("src/index.ts")]),
  file("README.md"),
];

test("something gets another name, in the place where that belongs", () => {
  expect(moveNode(FILES, "src/", "a/")).toEqual([
    directory("a/", [directory("a/web/", [file("a/web/app.tsx")]), file("a/index.ts")]),
    directory("docs/"),
    file("README.md"),
  ]);
  expect(moveNode(FILES, "src/index.ts", "src/z.ts")).toEqual(
    FILES.with(1, directory("src/", [directory("src/web/", [file("src/web/app.tsx")]), file("src/z.ts")])),
  );
});

test("something moves to another directory, with all that is in it", () => {
  expect(moveNode(FILES, "README.md", "src/web/README.md")).toEqual([
    directory("docs/"),
    directory("src/", [
      directory("src/web/", [file("src/web/app.tsx"), file("src/web/README.md")]),
      file("src/index.ts"),
    ]),
  ]);
  expect(moveNode(FILES, "src/web/", "web/")).toEqual([
    directory("docs/"),
    directory("src/", [file("src/index.ts")]),
    directory("web/", [file("web/app.tsx")]),
    file("README.md"),
  ]);
});

test("something does not show after it moves to a directory that is not open", () => {
  expect(moveNode(FILES, "README.md", "docs/README.md")).toEqual(FILES.slice(0, 2));
});

test("nothing happens to a list that has the change already, or that is not there", () => {
  expect(moveNode(FILES, "nope", "README.md")).toBe(FILES);
  expect(moveNode(null, "a", "b")).toBeNull();
  expect(removeNode(null, "a")).toBeNull();
});

test("something is taken out, with all that is in it", () => {
  expect(removeNode(FILES, "src/")).toEqual([directory("docs/"), file("README.md")]);
  expect(removeNode(FILES, "src/web/app.tsx")).toEqual(
    FILES.with(1, directory("src/", [directory("src/web/", []), file("src/index.ts")])),
  );
  expect(removeNode(FILES, "nope")).toEqual(FILES);
});

test("something may show if it is there, or in a directory that is not known yet", () => {
  for (const path of ["README.md", "src/", "src/web/app.tsx", "docs/a.md", "docs/a/b.md"]) {
    expect(mayShow(FILES, path)).toBe(true);
  }
  for (const path of ["nope", "src/nope.ts", "src/nope/app.tsx", "nope/app.tsx"]) {
    expect(mayShow(FILES, path)).toBe(false);
  }
  expect(mayShow(undefined, "README.md")).toBe(true);
  expect(mayShow(null, "README.md")).toBe(false);
  expect(mayShow([directory("src/", null)], "src/index.ts")).toBe(false);
});
