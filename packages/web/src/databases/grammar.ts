import type { TextmateGrammar } from "modern-monaco/core";
import type { Dialect } from "./dialects.ts";

/** Makes the grammar that the editor colors the queries for a kind of database with. */
export function createGrammar({ kind, keywords, otherWords, types }: Dialect): TextmateGrammar {
  // The longest ones first, as the first one that fits is taken.
  const phrases = [...keywords, ...otherWords].sort((a, b) => b.length - a.length);
  const toMatch = (words: readonly string[]) =>
    `(?i)(?<![\\w.$])(?:${words.join("|").replaceAll(" ", "\\s+")})(?![\\w$])`;
  return {
    name: kind,
    scopeName: `source.${kind}`,
    patterns: [
      { name: "comment.line.double-dash.sql", match: "--.*$" },
      { name: "comment.block.sql", begin: "/\\*", end: "\\*/" },
      {
        name: "string.quoted.single.sql",
        begin: "(?<!\\w)[xX]?'",
        end: "'(?!')",
        patterns: [{ name: "constant.character.escape.sql", match: "''" }],
      },
      { name: "variable.other.sql", begin: '"', end: '"(?!")', patterns: [{ match: '""' }] },
      { name: "variable.other.sql", begin: "`", end: "`(?!`)", patterns: [{ match: "``" }] },
      { name: "variable.other.sql", begin: "\\[", end: "\\]" },
      {
        name: "constant.numeric.sql",
        match: "(?<![\\w$])(?:0[xX][0-9a-fA-F]+|(?:\\d+(?:\\.\\d*)?|\\.\\d+)(?:[eE][-+]?\\d+)?)(?![\\w$])",
      },
      { name: "keyword.other.sql", match: toMatch(phrases) },
      { name: "storage.type.sql", match: toMatch(types) },
      { name: "entity.name.function.sql", match: "(?<![\\w$])[A-Za-z_][\\w$]*(?=\\()" },
      { name: "variable.parameter.sql", match: "\\?\\d*|[:@$][A-Za-z_]\\w*" },
      { name: "keyword.operator.sql", match: "\\|\\||->>?|[-+*/%&|~<>=!]+" },
    ],
  };
}
