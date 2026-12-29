import { collectLanguageNames } from "@manualpilot/mp-dev-server/editor-files" with { type: "macro" };
import { grammars } from "modern-monaco/shiki";

/** The language of a text that is only that, as the editor calls it. */
export const PLAIN_TEXT = "plaintext";
export const MARKDOWN = "markdown";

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
