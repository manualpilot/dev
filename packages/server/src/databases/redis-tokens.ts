/** A part of a text with commands for Redis. White space has none. */
export interface RedisToken {
  /** The name of a command is an argument too. A line break ends a command, unless it is in quotes. */
  type: "argument" | "comment" | "end";
  /** With the quotes, if there are any. */
  text: string;
  start: number;
  end: number;
}

/**
 * As redis-cli reads them, where quotes can also start within an argument. Only a whole line can be a comment. Double
 * quotes that are still open can end with a backslash that has nothing after it.
 */
const TOKENS =
  /(?<comment>#(?<=(?:^|\n)[^\S\n]*#)[^\n]*)|(?<end>\n)|(?<argument>(?:"(?:\\[\s\S]|[^"\\])*["\\]?|'(?:\\'|[^'])*(?:'|$)|[^\s"'])+)/g;

/** Splits a text into the parts that Redis sees in it. The web app uses this too. */
export function tokenizeRedis(text: string): RedisToken[] {
  return Array.from(text.matchAll(TOKENS), ({ 0: found, index, groups = {} }) => {
    const [type] = Object.entries(groups).find(([, text]) => text !== undefined) ?? [];
    return { type: type as RedisToken["type"], text: found, start: index, end: index + found.length };
  });
}

/** Splits a text into its commands, each with the arguments as they are written. */
export function splitCommands(text: string): string[][] {
  const commands: string[][] = [[]];
  for (const { type, text: argument } of tokenizeRedis(text)) {
    if (type === "end") commands.push([]);
    else if (type === "argument") commands.at(-1)?.push(argument);
  }
  return commands.filter((command) => command.length > 0);
}
