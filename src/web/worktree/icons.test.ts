import { expect, test } from "bun:test";
import { findIcon } from "./icons.ts";

const CLOSED = { isOpen: false, scheme: "dark" } as const;

test.each([
  ["app.ts", "file_type_typescript"],
  // The longest extension counts, and the whole name comes before that.
  ["css.d.ts", "file_type_typescriptdef"],
  ["package.json", "file_type_npm"],
  ["README.MD", "file_type_markdown"],
  [".gitignore", "file_type_git"],
  // Those that VS Code finds itself.
  ["Makefile", "file_type_gnu"],
  [".env.local", "file_type_dotenv"],
  ["no-extension", "default_file"],
  ["file.unknown", "default_file"],
  ["constructor", "default_file"],
  ["file.constructor", "default_file"],
])("the icon for the file %s is %s", (name, icon) => {
  expect(findIcon({ name, path: `some/${name}` }, CLOSED)).toBe(`/api/icons/${icon}`);
});

test("the icon for a directory goes by its name, and shows whether it is open", () => {
  const src = { name: "src", path: "src/" };
  expect(findIcon(src, CLOSED)).toBe("/api/icons/folder_type_src");
  expect(findIcon(src, { ...CLOSED, isOpen: true })).toBe("/api/icons/folder_type_src_opened");

  // This would be another icon for a file.
  const other = { name: "package.json", path: "package.json/" };
  expect(findIcon(other, CLOSED)).toBe("/api/icons/default_folder");
  expect(findIcon(other, { ...CLOSED, isOpen: true })).toBe("/api/icons/default_folder_opened");
});

test("some icons are different on a light page", () => {
  const light = { isOpen: false, scheme: "light" } as const;
  const agents = { name: "AGENTS.md", path: "AGENTS.md" };
  expect(findIcon(agents, CLOSED)).toBe("/api/icons/file_type_agents");
  expect(findIcon(agents, light)).toBe("/api/icons/file_type_light_agents");
  expect(findIcon({ name: "app.ts", path: "app.ts" }, light)).toBe("/api/icons/file_type_typescript");
});
