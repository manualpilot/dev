import { collectLanguageNames } from "@manualpilot/mp-dev-server/editor-files" with { type: "macro" };
import { getGrammarInfo, getLanguageIdFromPath, grammars } from "modern-monaco/shiki";

/** The language of a text that is only that, as the editor calls it. */
export const PLAIN_TEXT = "plaintext";
export const MARKDOWN = "markdown";

/** Languages by extension, or by the whole name of a file, for those that the editor does not know. */
const MORE_EXTENSIONS = new Map([
  ["cc", "cpp"],
  ["conf", "ini"],
  ["cxx", "cpp"],
  ["h", "c"],
  ["hh", "cpp"],
  ["hpp", "cpp"],
  ["htm", "html"],
  ["justfile", "just"],
  ["patch", "diff"],
  ["pyi", "python"],
  ["svg", "xml"],
]);

const NAMES = new Map([...Object.entries(collectLanguageNames()), [PLAIN_TEXT, "Plain Text"]]);

/** The languages to pick from, in the order of their names. Some grammars are only for a part of others. */
export const LANGUAGES = [PLAIN_TEXT, ...grammars.filter(({ injectTo }) => !injectTo).map(({ name }) => name)]
  .flatMap((id) => {
    const name = NAMES.get(id);
    return name === undefined ? [] : [{ id, name }];
  })
  .sort((a, b) => a.name.localeCompare(b.name, "en"));

/** The name of a language as it is written. */
export function nameLanguage(id: string) {
  return NAMES.get(id) ?? id;
}

/** Finds the languages that have all words of a search in their name, those that start with it first. */
export function searchLanguages(search: string) {
  const text = search.trim().toLowerCase();
  const words = text.split(/\s+/);
  const found = LANGUAGES.filter(({ id, name }) =>
    words.every((word) => name.toLowerCase().includes(word) || id.includes(word)),
  );
  const starts = ({ name }: { name: string }) => name.toLowerCase().startsWith(text);
  return [...found.filter(starts), ...found.filter((language) => !starts(language))];
}

/** Finds the language of a file by its name. Some have no extension, such as "Makefile". */
export function findLanguage(name: string) {
  const extension = /\.([^.]+)$/.exec(name)?.[1]?.toLowerCase() ?? "";
  return (
    getLanguageIdFromPath(name) ?? MORE_EXTENSIONS.get(extension) ?? findCodeLanguage(name) ?? PLAIN_TEXT
  );
}

/** Finds the language that a block of code has by its name there, which can be a short one, such as "ts". */
export function findCodeLanguage(name: string) {
  return getGrammarInfo(name)?.name ?? MORE_EXTENSIONS.get(name.toLowerCase());
}
