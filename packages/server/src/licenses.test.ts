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
  expect(project).toMatchObject({ name: "mp-dev", license: "MIT OR Apache-2.0" });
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
    "@manualpilot/mp-dev-server",
    "@manualpilot/mp-dev-web",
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
  expect(names).toContainValues([
    "DejaVu Sans Mono",
    "Noto Emoji",
    "Noto Sans Symbols",
    "Noto Sans Symbols 2",
  ]);
  const icons = licenses.find(({ name }) => name === "Symbols Nerd Font")?.text;
  for (const name of ["Ryan L McIntyre", "Codicons", "Font Awesome", "Material Design Icons"]) {
    expect(icons).toContain(name);
  }
});

test("the language servers are there, each version of TypeScript with its own notices", () => {
  for (const [name, version, text] of [
    ["TypeScript", "7.1.2", "NOTICES AND INFORMATION"],
    ["TypeScript", "6.0.3", "Apache License"],
    ["TypeScript", "5.9.3", "Apache License"],
    ["typescript-language-server", "6.1.0", "Apache License"],
    ["ty", "1.5.0", "Astral Software"],
    ["rust-analyzer", "2026-12-28", "Permission is hereby granted"],
  ] as const) {
    const license = licenses.find((license) => license.name === name && license.version === version);
    expect(license?.text).toContain(text);
  }
});

test("the fonts of the preferences are there", () => {
  for (const name of [
    ...["Roboto", "Roboto Mono", "IBM Plex Sans", "IBM Plex Mono", "Fira Sans", "Fira Code"],
    ...["Noto Sans", "Noto Sans Mono"],
    ...["JetBrains Mono", "Cascadia Code"],
  ]) {
    expect(licenses.find((license) => license.name === name)?.text).toContain("SIL OPEN FONT LICENSE");
  }
});

test("each is there once, with its license and the text of it", () => {
  expect(new Set(licenses.map(({ name, version }) => `${name}@${version}`)).size).toBe(licenses.length);
  expect(licenses.filter(({ license, text }) => !license || !text)).toEqual([]);
});

test("the API sends them as they are, after they went through the macro", async () => {
  // As in the web app, as a version can look like a date.
  const { api } = treaty(createApi(openDatabase(":memory:")), { parseDate: false });
  const { data } = await api.licenses.get();
  expect(data).toEqual(licenses);
});
