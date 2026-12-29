/** A part of a text in SQL. White space has none. */
export interface SqlToken {
  /** A quoted name is one in double quotes, backticks or brackets. */
  type: "word" | "quoted" | "string" | "number" | "symbol" | "comment";
  text: string;
  start: number;
  end: number;
}

/** What is in quotes can go on until the end, while it is being typed. */
const TOKENS = new RegExp(
  [
    /(?<comment>--[^\n]*|\/\*[\s\S]*?(?:\*\/|$))/,
    /(?<string>[xX]?'[^']*(?:''[^']*)*(?:'|$))/,
    /(?<quoted>"[^"]*(?:""[^"]*)*(?:"|$)|`[^`]*(?:``[^`]*)*(?:`|$)|\[[^\]]*(?:\]|$))/,
    /(?<number>\.?\d[\w.]*)/,
    /(?<word>[A-Za-z_\x80-\uffff][\w$\x80-\uffff]*)/,
    /(?<symbol>[^\s])/,
  ]
    .map(({ source }) => source)
    .join("|"),
  "g",
);

/** Splits a text into the parts that SQLite sees in it. The web app uses this too. */
export function tokenizeSql(sql: string): SqlToken[] {
  return [...sql.matchAll(TOKENS)].map(({ 0: text, index, groups = {} }) => {
    const [type] = Object.entries(groups).find(([, match]) => match !== undefined) ?? [];
    return { type: type as SqlToken["type"], text, start: index, end: index + text.length };
  });
}

/** The name that a word or a quoted name stands for. The closing quote can be missing. */
export function readName({ type, text }: SqlToken) {
  if (type !== "quoted") return text;
  const quote = text[0] === "[" ? "]" : (text[0] ?? "");
  const isClosed = text.length > 1 && text.endsWith(quote);
  return text.slice(1, isClosed ? -1 : undefined).replaceAll(quote + quote, quote);
}

/** Splits a text into its statements, without those that are empty. The ones in a trigger are a part of that. */
export function splitStatements(sql: string): SqlToken[][] {
  const statements: SqlToken[][] = [];
  let statement: SqlToken[] = [];
  for (const token of tokenizeSql(sql)) {
    if (token.type === "comment") continue;
    if (token.text !== ";") statement.push(token);
    else if (isOpenTrigger(statement)) statement.push(token);
    else if (statement.length > 0) {
      statements.push(statement);
      statement = [];
    }
  }
  return statement.length > 0 ? [...statements, statement] : statements;
}

/** Whether these are the start of a statement that makes a trigger, which goes on until there is "; END". */
function isOpenTrigger(tokens: readonly SqlToken[]) {
  const isWord = (token: SqlToken | undefined, ...words: string[]) =>
    token?.type === "word" && words.includes(token.text.toUpperCase());
  const start = tokens.findIndex((token) => !isWord(token, "EXPLAIN", "QUERY", "PLAN"));
  if (!isWord(tokens[start], "CREATE")) return false;
  if (!isWord(tokens[start + (isWord(tokens[start + 1], "TEMP", "TEMPORARY") ? 2 : 1)], "TRIGGER"))
    return false;
  return !(isWord(tokens.at(-1), "END") && tokens.at(-2)?.text === ";");
}
