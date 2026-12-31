import type { DatabaseKind } from "./types.ts";

/** A part of a text in SQL. White space has none. */
export interface SqlToken {
  /** A quoted name is one in double quotes. In SQLite, it can also be in backticks or brackets. */
  type: "word" | "quoted" | "string" | "number" | "symbol" | "comment";
  text: string;
  start: number;
  end: number;
}

const NUMBER = /(?<number>\.?\d[\w.]*)/;
const WORD = /(?<word>[A-Za-z_\x80-\uffff][\w$\x80-\uffff]*)/;
const SYMBOL = /(?<symbol>[^\s])/;

/** What is in quotes can go on until the end, while it is being typed. */
const TOKENS: Readonly<Record<DatabaseKind, RegExp>> = {
  sqlite: join(
    /(?<comment>--[^\n]*|\/\*[\s\S]*?(?:\*\/|$))/,
    /(?<string>[xX]?'[^']*(?:''[^']*)*(?:'|$))/,
    /(?<quoted>"[^"]*(?:""[^"]*)*(?:"|$)|`[^`]*(?:``[^`]*)*(?:`|$)|\[[^\]]*(?:\]|$))/,
    NUMBER,
    WORD,
    SYMBOL,
  ),
  postgres: join(
    // Of a comment in /* and */ this is only the start, as there can be others in it.
    /(?<comment>--[^\n]*|\/\*)/,
    // Only one that starts with an E can have a \' in it. The last kind is as in $$text$$ and $tag$text$tag$.
    /(?<string>[eE]'[^'\\]*(?:(?:\\[\s\S]|'')[^'\\]*)*(?:'|$)|(?:[bBnNxX]|[uU]&)?'[^']*(?:''[^']*)*(?:'|$)|\$(?<tag>(?:[A-Za-z_\x80-\uffff][\w\x80-\uffff]*)?)\$[\s\S]*?(?:\$\k<tag>\$|$))/,
    /(?<quoted>"[^"]*(?:""[^"]*)*(?:"|$))/,
    NUMBER,
    WORD,
    SYMBOL,
  ),
};

function join(...patterns: readonly RegExp[]) {
  return new RegExp(patterns.map(({ source }) => source).join("|"), "g");
}

/** Splits a text into the parts that the database sees in it. The web app uses this too. */
export function tokenizeSql(sql: string, kind: DatabaseKind): SqlToken[] {
  const tokens: SqlToken[] = [];
  const pattern = new RegExp(TOKENS[kind]);
  while (true) {
    const match = pattern.exec(sql);
    if (!match) return tokens;
    const { 0: found, index: start, groups = {} } = match;
    const [type] = Object.entries(groups).find(([, text]) => text !== undefined) ?? [];
    if (kind === "postgres" && found === "/*") pattern.lastIndex = findCommentEnd(sql, start);
    const end = pattern.lastIndex;
    tokens.push({ type: type as SqlToken["type"], text: sql.slice(start, end), start, end });
  }
}

/** Finds the end of a comment that can have others in it. */
function findCommentEnd(sql: string, start: number) {
  let depth = 0;
  for (const { 0: mark, index } of sql.slice(start).matchAll(/\/\*|\*\//g)) {
    depth += mark === "/*" ? 1 : -1;
    if (depth === 0) return start + index + mark.length;
  }
  return sql.length;
}

/** The name that a word or a quoted name stands for. The closing quote can be missing. */
export function readName({ type, text }: SqlToken) {
  if (type !== "quoted") return text;
  const quote = text[0] === "[" ? "]" : (text[0] ?? "");
  const isClosed = text.length > 1 && text.endsWith(quote);
  return text.slice(1, isClosed ? -1 : undefined).replaceAll(quote + quote, quote);
}

/** Whether a token is one of these words, which are in uppercase. */
export function isWord(token: SqlToken | undefined, ...words: readonly string[]) {
  return token?.type === "word" && words.includes(token.text.toUpperCase());
}

/** Splits a text into its statements, without those that are empty. The ones in another one are a part of that. */
export function splitStatements(sql: string, kind: DatabaseKind): SqlToken[][] {
  const isOpen = { sqlite: isOpenTrigger, postgres: isOpenBody }[kind];
  const statements: SqlToken[][] = [];
  let statement: SqlToken[] = [];
  for (const token of tokenizeSql(sql, kind)) {
    if (token.type === "comment") continue;
    if (token.text !== ";") statement.push(token);
    else if (isOpen(statement)) statement.push(token);
    else if (statement.length > 0) {
      statements.push(statement);
      statement = [];
    }
  }
  return statement.length > 0 ? [...statements, statement] : statements;
}

/** Whether these are the start of a statement that makes a trigger, which goes on until there is "; END". */
function isOpenTrigger(tokens: readonly SqlToken[]) {
  const start = tokens.findIndex((token) => !isWord(token, "EXPLAIN", "QUERY", "PLAN"));
  if (!isWord(tokens[start], "CREATE")) return false;
  if (!isWord(tokens[start + (isWord(tokens[start + 1], "TEMP", "TEMPORARY") ? 2 : 1)], "TRIGGER"))
    return false;
  return !(isWord(tokens.at(-1), "END") && tokens.at(-2)?.text === ";");
}

/**
 * Whether these are the start of a statement that has others in it. In Postgres, those of a rule are in brackets, and
 * those of a function can be between "BEGIN ATOMIC" and "END". Usually, they are in a string.
 */
function isOpenBody(tokens: readonly SqlToken[]) {
  const isReplacing = isWord(tokens[1], "OR") && isWord(tokens[2], "REPLACE");
  const makesFunction =
    isWord(tokens[0], "CREATE") && isWord(tokens[isReplacing ? 3 : 1], "FUNCTION", "PROCEDURE");
  let brackets = 0;
  let blocks = 0;
  for (const [index, token] of tokens.entries()) {
    if (token.text === "(") brackets++;
    else if (token.text === ")") brackets--;
    else if (!makesFunction) continue;
    else if (isWord(token, "ATOMIC") && isWord(tokens[index - 1], "BEGIN")) blocks++;
    else if (blocks > 0 && isWord(token, "CASE")) blocks++;
    else if (blocks > 0 && isWord(token, "END")) blocks--;
  }
  return brackets > 0 || blocks > 0;
}
