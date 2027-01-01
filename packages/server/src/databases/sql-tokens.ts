import type { DatabaseKind } from "./types.ts";

/** A part of a text in SQL. White space has none. */
export interface SqlToken {
  /**
   * A quoted name is one in double quotes. In SQLite, it can also be in backticks or brackets, and in MySQL only in
   * backticks. Only MySQL has variables, as in @a and @@b, and delimiters, which are the lines that say what ends a
   * statement in place of a semicolon, and what does so from there on.
   */
  type: "word" | "quoted" | "string" | "number" | "symbol" | "comment" | "variable" | "delimiter";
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
  mysql: join(
    // What is in a comment that starts with /*! or /*M! runs, so that is not one.
    /(?<comment>--(?=\s|$)[^\n]*|#[^\n]*|\/\*(?!M?!)[\s\S]*?(?:\*\/|$))/,
    /(?<string>[bBnNxX]?'[^'\\]*(?:(?:\\[\s\S]|'')[^'\\]*)*(?:'|\\?$)|"[^"\\]*(?:(?:\\[\s\S]|"")[^"\\]*)*(?:"|\\?$))/,
    /(?<quoted>`[^`]*(?:``[^`]*)*(?:`|$))/,
    /(?<variable>@@?[\w$.\x80-\uffff]+)/,
    NUMBER,
    WORD,
    /(?<symbol>\/\*M?!\d*|\*\/(?!\*)|[^\s])/,
  ),
};

/** The end of a line that says what ends a statement from there on. */
const DELIMITER = /[ \t]+(?<delimiter>\S+)[^\n]*/y;

/** What a statement can make in MySQL, after the words that say how. */
const MADE = [
  ...["TABLE", "VIEW", "INDEX", "DATABASE", "SCHEMA", "USER", "ROLE", "SERVER", "SEQUENCE"],
  ...["PROCEDURE", "FUNCTION", "TRIGGER", "EVENT"],
];

function join(...patterns: readonly RegExp[]) {
  return new RegExp(patterns.map(({ source }) => source).join("|"), "g");
}

/** Splits a text into the parts that the database sees in it. The web app uses this too. */
export function tokenizeSql(sql: string, kind: DatabaseKind): SqlToken[] {
  const tokens: SqlToken[] = [];
  const pattern = new RegExp(TOKENS[kind]);
  /** Only if it is another one than the semicolon. */
  let delimiter: string | undefined;
  while (true) {
    const match = pattern.exec(sql);
    if (!match) return tokens;
    const { 0: found, index: start, groups = {} } = match;
    let [type] = Object.entries(groups).find(([, text]) => text !== undefined) ?? [];
    if (kind === "postgres" && found === "/*") pattern.lastIndex = findCommentEnd(sql, start);
    if (kind === "mysql" && /^delimiter$/i.test(found) && /(?:^|\n)[ \t]*$/.test(sql.slice(0, start))) {
      const line = new RegExp(DELIMITER);
      line.lastIndex = pattern.lastIndex;
      const named = line.exec(sql)?.groups?.delimiter;
      if (named !== undefined) {
        type = "delimiter";
        delimiter = named === ";" ? undefined : named;
        pattern.lastIndex = line.lastIndex;
      }
    } else if (delimiter !== undefined && ["word", "number", "symbol"].includes(type ?? "")) {
      // It can come right after a word, and have characters that could be a part of that.
      const index = sql.startsWith(delimiter, start) ? 0 : found.indexOf(delimiter);
      if (index === 0) type = "delimiter";
      if (index !== -1) pattern.lastIndex = start + (index || delimiter.length);
    }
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
  const isOpen = { sqlite: isOpenTrigger, postgres: isOpenBody, mysql: isOpenRoutine }[kind];
  const statements: SqlToken[][] = [];
  let statement: SqlToken[] = [];
  let hasDelimiter = false;
  for (const token of tokenizeSql(sql, kind)) {
    if (token.type === "comment") continue;
    const isDelimiter = token.type === "delimiter";
    if (isDelimiter && /^delimiter\s/i.test(token.text)) hasDelimiter = !/^\S+\s+;(?:\s|$)/.test(token.text);
    if (!isDelimiter && token.text !== ";") statement.push(token);
    else if (!isDelimiter && (hasDelimiter || isOpen(statement))) statement.push(token);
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

/**
 * Whether these are the start of a statement in MySQL that has others in it, which are between "BEGIN" and "END". An
 * "END" can also be that of a "CASE", while those of the other blocks have another word after them, as in "END IF". In
 * MariaDB, there can also be a block without anything that it is for, as in "BEGIN NOT ATOMIC".
 */
function isOpenRoutine(tokens: readonly SqlToken[]) {
  // It can be in a comment that runs, as in a dump.
  const [first, second] = tokens.filter(({ type }) => type === "word");
  const made = tokens.find((token) => isWord(token, ...MADE));
  const makesRoutine =
    isWord(first, "CREATE", "ALTER") && isWord(made, "PROCEDURE", "FUNCTION", "TRIGGER", "EVENT");
  if (!makesRoutine && !(isWord(first, "BEGIN") && isWord(second, "NOT"))) return false;
  let blocks = 0;
  for (const [index, token] of tokens.entries()) {
    const isEnd = isWord(tokens[index - 1], "END");
    if (isWord(token, "BEGIN") || (isWord(token, "CASE") && !isEnd)) blocks++;
    else if (isWord(token, "END") && !isWord(tokens[index + 1], "IF", "LOOP", "REPEAT", "WHILE")) blocks--;
  }
  return blocks > 0;
}
