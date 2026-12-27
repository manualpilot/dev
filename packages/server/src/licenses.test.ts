import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { treaty } from "@elysiajs/eden";
import { createApi } from "./api.ts";
import { openDatabase } from "./database.ts";
import { collectLicenses } from "./licenses.ts";

const licenses = collectLicenses();
const names = licenses.map(({ name }) => name);

test("the project itself comes first, with both of its licenses", () => {
  const [project] = licenses;
  expect(project).toMatchObject({ name: "Manualpilot Develop", license: "MIT OR Apache-2.0" });
  for (const file of ["LICENSE-MIT", "LICENSE-APACHE"]) {
    const text = readFileSync(join(import.meta.dir, "../../..", file), "utf8");
    expect(project?.text).toContain(text.trimEnd());
  }
});

test("Bun and the packages of the server and the web app are there, also those that they need", () => {
  expect(names).toContainValues(["Bun", "elysia", "react", "scheduler"]);
  // A peer dependency.
  expect(names).toContain("y-protocols");
});

test("the project's own packages and what is only for development are not there", () => {
  for (const name of [
    "@manualpilot/develop-server",
    "@manualpilot/develop-web",
    "typescript",
    "@types/react",
    "@playwright/test",
  ]) {
    expect(names).not.toContain(name);
  }
});

test("the icons are there, without what the extension that they come from depends on", () => {
  expect(names).toContain("vscode-icons");
  for (const name of ["inversify", "lodash", "open"]) expect(names).not.toContain(name);
});

test("the editor is there with its grammars and themes, without the TypeScript that it does not use", () => {
  expect(names).toContainValues(["modern-monaco", "tm-grammars", "tm-themes"]);
  expect(names).not.toContain("typescript");
});

test("the terminal is there with Ghostty, which is in it, and its fonts", () => {
  expect(licenses.find(({ name }) => name === "restty")?.text).toContain(
    "Mitchell Hashimoto, Ghostty contributors",
  );
  expect(names).toContain("dejavu-fonts-ttf");
  const icons = licenses.find(({ name }) => name === "symbols-nerd-font")?.text;
  for (const name of ["Ryan L McIntyre", "Codicons", "Font Awesome", "Material Design Icons"]) {
    expect(icons).toContain(name);
  }
});

test("the fonts of the preferences are there", () => {
  const fonts = licenses.filter(({ name }) => name.startsWith("@expo-google-fonts/"));
  expect(fonts.map(({ name }) => name.replace(/.*\//, ""))).toContainValues([
    ...["roboto", "roboto-mono", "ibm-plex-sans", "ibm-plex-mono", "fira-sans", "fira-code"],
    ...["noto-sans", "noto-sans-mono"],
    ...["jetbrains-mono", "cascadia-code"],
  ]);
  for (const { text } of fonts) expect(text).toContain("SIL OPEN FONT LICENSE");
});

test("each is there once, with its license and the text of it", () => {
  expect(new Set(licenses.map(({ name, version }) => `${name}@${version}`)).size).toBe(licenses.length);
  expect(licenses.filter(({ license, text }) => !license || !text)).toEqual([]);
});

test("the API sends them as they are, after they went through the macro", async () => {
  const { data } = await treaty(createApi(openDatabase(":memory:"))).api.licenses.get();
  expect(data).toEqual(licenses);
});
