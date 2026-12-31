import { expect, test } from "bun:test";
import { sortPicked } from "./picked.ts";

/** A file as it is when the directory at the start of the path was picked. */
function file(path: string) {
  return Object.assign(new File([], path.replace(/.*\//, "")), { webkitRelativePath: path });
}

test("a picked directory has its files in the directories that they were in, without what Git keeps there", () => {
  const paths = [
    "top/src/web/a.ts",
    "top/.git/config",
    "top/src/.git/HEAD",
    "top/b.ts",
    "top/src/.gitignore",
  ];
  const files = paths.map(file);
  expect(sortPicked(files)).toEqual([
    {
      name: "top",
      content: {
        directories: ["src", "src/web"],
        files: [
          { path: "src/web/a.ts", file: files[0] as File },
          { path: "b.ts", file: files[3] as File },
          { path: "src/.gitignore", file: files[4] as File },
        ],
      },
    },
  ]);
});

test("picked files are only files, and there can be none", () => {
  const files = ["a", "b"].map((name) => Object.assign(new File([], name), { webkitRelativePath: "" }));
  expect(sortPicked(files)).toEqual(files);
  expect(sortPicked([])).toEqual([]);
});
