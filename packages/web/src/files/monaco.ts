import { DEFAULT_THEME } from "@mantine/core";
import { init, type TextmateTheme } from "modern-monaco/core";
import {
  getGrammarInfo,
  getLanguageIdFromPath,
  type Highlighter,
  initShiki,
  setDefaultWasmLoader,
} from "modern-monaco/shiki";
import darkPlus from "tm-themes/themes/dark-plus.json";
import lightPlus from "tm-themes/themes/light-plus.json";
import { DIALECTS } from "../databases/dialects.ts";
import { createGrammar } from "../databases/grammar.ts";
import { PLAIN_TEXT } from "./languages.ts";

/** The themes of the editor, with the background of the page. */
const THEMES = {
  light: { ...lightPlus, colors: { ...lightPlus.colors, "editor.background": DEFAULT_THEME.white } },
  dark: { ...darkPlus, colors: { ...darkPlus.colors, "editor.background": DEFAULT_THEME.colors.dark[7] } },
};

/** Languages by extension, for those that the editor does not know. */
const MORE_EXTENSIONS = new Map([
  ["cc", "cpp"],
  ["conf", "ini"],
  ["cxx", "cpp"],
  ["h", "c"],
  ["hh", "cpp"],
  ["hpp", "cpp"],
  ["htm", "html"],
  ["patch", "diff"],
  ["svg", "xml"],
]);

export type Monaco = Awaited<ReturnType<typeof init>>;

let monaco: Promise<Monaco> | undefined;

/** Loads the editor, the first time that it is needed. */
export function loadMonaco() {
  monaco ??= startMonaco();
  return monaco;
}

async function startMonaco() {
  return init({ cdn: window.location.origin, highlighter: await loadHighlighter() });
}

let highlighter: Promise<Highlighter> | undefined;

/** Loads what finds the colors of code, which is also there without an editor. */
function loadHighlighter() {
  highlighter ??= startHighlighter();
  return highlighter;
}

function startHighlighter() {
  // This and the grammars would come from a CDN otherwise. The editor itself is in the import map of the page.
  setDefaultWasmLoader(() => fetch("/modern-monaco/onig.wasm"));
  return initShiki({
    cdn: window.location.origin,
    themes: Object.values(THEMES) as TextmateTheme[],
    langs: Object.values(DIALECTS).map(createGrammar),
  });
}

/** A part of a line of code. */
interface CodeToken {
  content: string;
  /** Custom properties for each color scheme, such as "--shiki-light" and "--shiki-dark" for the color. */
  htmlStyle: Record<string, string>;
}

/** Finds the parts of code that have a color of their own, by line. The language is one that has a grammar. */
export async function tokenizeCode(code: string, language: string): Promise<CodeToken[][]> {
  const highlighter = await loadHighlighter();
  await highlighter.loadGrammarFromCDN(language, ...(getGrammarInfo(language)?.embedded ?? []));
  const themes = { light: THEMES.light.name, dark: THEMES.dark.name };
  return highlighter.codeToTokens(code, { lang: language, themes, defaultColor: false }).tokens;
}

export function setColorScheme(monaco: Monaco, scheme: keyof typeof THEMES) {
  monaco.editor.setTheme(THEMES[scheme].name);
}

/** Finds the language of a file by its name. Some have no extension, such as "Makefile". */
export function findLanguage(name: string) {
  const extension = /\.([^.]+)$/.exec(name)?.[1]?.toLowerCase() ?? "";
  return (
    getLanguageIdFromPath(name) ?? MORE_EXTENSIONS.get(extension) ?? getGrammarInfo(name)?.name ?? PLAIN_TEXT
  );
}

/** Finds the language that a block of code has by its name there, which can be a short one, such as "ts". */
export function findCodeLanguage(name: string) {
  return getGrammarInfo(name)?.name ?? MORE_EXTENSIONS.get(name.toLowerCase());
}
