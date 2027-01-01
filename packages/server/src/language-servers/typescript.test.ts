import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { anyFile, filesIn } from "../file-access.ts";
import { createTemporaryDirectory } from "../test-repository.ts";
import { findTypeScript } from "./typescript.ts";

let root: string;
beforeEach(() => {
  root = createTemporaryDirectory();
});
afterEach(() => rmSync(root, { recursive: true }));

function write(path: string, content: unknown) {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), typeof content === "string" ? content : JSON.stringify(content));
}

test.each([
  ["5.9.3", "typescript-5"],
  ["~4.2", "typescript-5"],
  ["^6.0.1", "typescript-6"],
  [">=7 <8", "typescript-7"],
  ["v7.1", "typescript-7"],
  ["10.0.0", "typescript-7"],
  ["npm:typescript@5.1.0", "typescript-5"],
  ["latest", "typescript-7"],
  ["catalog:", "typescript-7"],
  ["*", "typescript-7"],
])("a package.json with the version %s is for %s", async (version, expected) => {
  write("package.json", { devDependencies: { typescript: version } });
  expect(await findTypeScript(root, "src/a.ts", anyFile)).toBe(expected as never);
});

test("without any version, it is the last one", async () => {
  expect(await findTypeScript(root, "a.ts", anyFile)).toBe("typescript-7");
  write("package.json", "not JSON");
  expect(await findTypeScript(root, "a.ts", anyFile)).toBe("typescript-7");
});

test("the nearest installed one counts, whatever a package.json asks for", async () => {
  write("package.json", { devDependencies: { typescript: "^7.0.0" } });
  write("node_modules/typescript/package.json", { version: "6.0.3" });
  write("old/package.json", { dependencies: { typescript: "^5.0.0" } });
  expect(await findTypeScript(root, "old/src/a.ts", anyFile)).toBe("typescript-6");
  write("old/node_modules/typescript/package.json", { version: "5.8.2" });
  expect(await findTypeScript(root, "old/src/a.ts", anyFile)).toBe("typescript-5");
  expect(await findTypeScript(root, "src/a.ts", anyFile)).toBe("typescript-6");
});

test("a sandbox cannot have the server read what is outside", async () => {
  const outside = createTemporaryDirectory();
  writeFileSync(join(outside, "package.json"), JSON.stringify({ version: "5.0.0" }));
  mkdirSync(join(root, "node_modules"));
  symlinkSync(outside, join(root, "node_modules/typescript"));
  expect(await findTypeScript(root, "a.ts", filesIn(root))).toBe("typescript-7");
  expect(await findTypeScript(root, "a.ts", anyFile)).toBe("typescript-5");
  rmSync(outside, { recursive: true });
});
