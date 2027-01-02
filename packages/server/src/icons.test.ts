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

test("the logo of Redis is there without the directory that it is on", () => {
  const shapes = (name: string) => icons[name]?.match(/<(path|polygon|ellipse) /g)?.length ?? 0;
  expect(shapes("file_type_redis")).toBe(shapes("folder_type_redis") - 1);
  expect(icons.file_type_redis).toContain('viewBox="9.5 10.5 22 22"');
});

test("an icon for the language of a file only counts if there is no other", () => {
  expect(files.pipfile).toBe("file_type_pip");
  expect(extensions).toMatchObject({ ts: "file_type_typescript", css: "file_type_css" });
});
