import type { TextmateGrammar } from "modern-monaco/core";
import type { Dialect } from "./dialects.ts";

/** What each kind of database has in its own way. */
interface OwnPatterns {
  /** The comments, the strings, and the names in quotes, without those that all of them have. */
  quoted: TextmateGrammar["patterns"];
  parameter: string;
}

const createString = (begin: string, escaped: string) => ({
  name: "string.quoted.single.sql",
  begin: `(?<!\\w)${begin}'`,
  end: "'(?!')",
  patterns: [{ name: "constant.character.escape.sql", match: escaped }],
});

const OWN: Readonly<Record<Dialect["kind"], OwnPatterns>> = {
  sqlite: {
    quoted: [
      { name: "comment.block.sql", begin: "/\\*", end: "\\*/" },
      createString("[xX]?", "''"),
      { name: "variable.other.sql", begin: "`", end: "`(?!`)", patterns: [{ match: "``" }] },
      { name: "variable.other.sql", begin: "\\[", end: "\\]" },
    ],
    parameter: "\\?\\d*|[:@$][A-Za-z_]\\w*",
  },
  postgres: {
    quoted: [
      { include: "#comment" },
      createString("[eE]", "''|\\\\."),
      createString("(?:[bBnNxX]|[uU]&)?", "''"),
      { name: "string.quoted.dollar.sql", begin: "(?<![\\w$])\\$((?:[A-Za-z_]\\w*)?)\\$", end: "\\$\\1\\$" },
    ],
    parameter: "\\$\\d+",
  },
};

/** Makes the grammar that the editor colors the queries for a kind of database with. */
export function createGrammar({ kind, keywords, otherWords, types }: Dialect): TextmateGrammar {
  const { quoted, parameter } = OWN[kind];
  // The longest ones first, as the first one that fits is taken.
  const phrases = [...keywords, ...otherWords].sort((a, b) => b.length - a.length);
  const toMatch = (words: readonly string[]) =>
    `(?i)(?<![\\w.$])(?:${words.join("|").replaceAll(" ", "\\s+")})(?![\\w$])`;
  return {
    name: kind,
    scopeName: `source.${kind}`,
    patterns: [
      { name: "comment.line.double-dash.sql", match: "--.*$" },
      ...quoted,
      { name: "variable.other.sql", begin: '"', end: '"(?!")', patterns: [{ match: '""' }] },
      {
        name: "constant.numeric.sql",
        match: "(?<![\\w$])(?:0[xX][0-9a-fA-F]+|(?:\\d+(?:\\.\\d*)?|\\.\\d+)(?:[eE][-+]?\\d+)?)(?![\\w$])",
      },
      { name: "keyword.other.sql", match: toMatch(phrases) },
      { name: "storage.type.sql", match: toMatch(types) },
      { name: "entity.name.function.sql", match: "(?<![\\w$])[A-Za-z_][\\w$]*(?=\\()" },
      { name: "variable.parameter.sql", match: parameter },
      { name: "keyword.operator.sql", match: "\\|\\||->>?|[-+*/%&|~<>=!]+" },
    ],
    repository: {
      // One that can have others in it.
      comment: {
        name: "comment.block.sql",
        begin: "/\\*",
        end: "\\*/",
        patterns: [{ include: "#comment" }],
      },
    },
  };
}
