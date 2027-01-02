import type { DatabaseKind, DatabaseSchema } from "@manualpilot/mp-dev-server/databases";
import type { languages } from "modern-monaco/editor-core";
import { loadMonaco, type Monaco } from "../files/monaco.ts";
import { type Suggestion, type Suggestions, suggest } from "./completions.ts";
import { DIALECTS } from "./dialects.ts";
import { parseQueryName } from "./query-views.ts";
import { suggestRedis } from "./redis-completions.ts";
import { getSchema } from "./schemas.ts";

let isSetUp = false;

/** Teaches the editor the languages of the queries, the first time that it is needed. */
export function setUpDialects() {
  if (isSetUp) return;
  isSetUp = true;
  // If it does not load, that shows in place of the text.
  loadMonaco().then(registerDialects, () => {});
}

/** The colors are there already. This is what else there is to a language, with what the databases have in them. */
function registerDialects(monaco: Monaco) {
  const { CompletionItemKind, CompletionItemInsertTextRule } = monaco.languages;
  const kinds: Record<Suggestion["type"], languages.CompletionItemKind> = {
    keyword: CompletionItemKind.Keyword,
    type: CompletionItemKind.TypeParameter,
    table: CompletionItemKind.Struct,
    view: CompletionItemKind.Interface,
    index: CompletionItemKind.Reference,
    trigger: CompletionItemKind.Event,
    column: CompletionItemKind.Field,
    function: CompletionItemKind.Function,
    setting: CompletionItemKind.Property,
    key: CompletionItemKind.Field,
  };

  const register = (
    kind: DatabaseKind,
    triggerCharacters: string[],
    isQuote: (character: string | undefined) => boolean,
    suggestAt: (text: string, offset: number, schema: DatabaseSchema | undefined) => Suggestions,
  ) => {
    monaco.languages.registerCompletionItemProvider(kind, {
      triggerCharacters,
      provideCompletionItems: (model, position, { triggerCharacter }) => {
        const text = model.getValue();
        const offset = model.getOffsetAt(position);
        // The path is a / with the name of the document after it.
        const query = parseQueryName(model.uri.path.slice(1));
        const schema = query && getSchema(`${query.session}:${query.sourceId}`);
        const { items, start, end, isExpected } = suggestAt(text, offset, schema);
        // A space comes after every word, and most of the time nobody looks for something then.
        if (triggerCharacter === " " && !isExpected) return { suggestions: [] };
        const range = monaco.Range.fromPositions(model.getPositionAt(start), model.getPositionAt(end));
        const isCall = text[offset] === "(";
        const isQuoted = isQuote(text[start]);
        return {
          suggestions: items.map(({ type, label, insert = label, detail }, index) => ({
            label: detail === undefined ? label : { label, description: detail },
            kind: kinds[type],
            insertText: type === "function" && !isCall ? `${insert}($0)` : insert,
            insertTextRules: type === "function" ? CompletionItemInsertTextRule.InsertAsSnippet : undefined,
            // The quotes are a part of what is typed.
            filterText: isQuoted ? insert : undefined,
            sortText: String(index).padStart(6, "0"),
            range,
          })),
        };
      },
    });
  };

  for (const dialect of Object.values(DIALECTS)) {
    const pairs = [
      { open: "(", close: ")" },
      { open: "[", close: "]" },
      ...toPairs("'", '"', ...(dialect.kind === "postgres" ? [] : ["`"])),
    ];
    monaco.languages.setLanguageConfiguration(dialect.kind, {
      comments: { lineComment: "--", blockComment: ["/*", "*/"] },
      brackets: [["(", ")"]],
      autoClosingPairs: pairs,
      surroundingPairs: pairs,
    });
    register(
      dialect.kind,
      [".", " ", dialect.quote],
      (character) => character === dialect.quote,
      (text, offset, schema) => suggest(text, offset, schema, dialect),
    );
  }

  monaco.languages.setLanguageConfiguration("redis", {
    comments: { lineComment: "#" },
    autoClosingPairs: toPairs("'", '"'),
    surroundingPairs: toPairs("'", '"'),
    // A key is one word, also with the colons in it.
    wordPattern: /[^\s"']+/,
  });
  register("redis", [" ", '"'], (character) => character === '"', suggestRedis);
}

/** What the editor closes by itself, unless it is a part of a text. */
function toPairs(...quotes: readonly string[]) {
  return quotes.map((quote) => ({ open: quote, close: quote, notIn: ["string", "comment"] }));
}
