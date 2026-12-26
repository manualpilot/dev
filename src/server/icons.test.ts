import { expect, test } from "bun:test";
import { collectIconNames, collectIcons } from "./icons.ts";

const icons = collectIcons();
const { files, extensions, directories, light } = collectIconNames();

test("there is an icon for every name, also for open directories and on a light page", () => {
  const onLight = (icon: string) => [icon, light[icon] ?? icon];
  const closed = ["default_folder", ...Object.values(directories)].flatMap(onLight);
  const names = [
    "default_file",
    ...[...Object.values(files), ...Object.values(extensions)].flatMap(onLight),
    ...closed,
    ...closed.map((name) => `${name}_opened`),
  ];
  expect(names.filter((name) => !icons[name]?.includes("<svg"))).toEqual([]);
});

test("an icon for the language of a file only counts if there is no other", () => {
  expect(files.pipfile).toBe("file_type_pip");
  expect(extensions).toMatchObject({ ts: "file_type_typescript", css: "file_type_css" });
});
