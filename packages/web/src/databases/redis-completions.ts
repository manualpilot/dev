import type { DatabaseSchema } from "@manualpilot/mp-dev-server/databases";
import { type RedisToken, tokenizeRedis } from "@manualpilot/mp-dev-server/redis-tokens";
import type { Suggestion, Suggestions } from "./completions.ts";

/** The commands that the names of settings come after. In the second one, there is a value after each of them. */
const GET_SETTING = "CONFIG GET";
const SET_SETTING = "CONFIG SET";

/** Writes a key as it can be in a command. What needs to be escaped is already. */
export function quoteKey(name: string) {
  return /^[^\s"'\\]+$/.test(name) ? name : `"${name}"`;
}

/** Finds what can come next at a place in a query for Redis. All of it is what the server has said that it knows. */
export function suggestRedis(text: string, offset: number, schema: DatabaseSchema | undefined): Suggestions {
  const tokens = tokenizeRedis(text);
  const current = tokens.find(({ type, start, end }) => type !== "end" && start < offset && offset <= end);
  const isQuoted = current !== undefined && /["']/.test(current.text);
  const range = { start: current?.start ?? offset, end: isQuoted ? current.end : offset };
  const nothing = { items: [], ...range, isExpected: false };
  if (current?.type === "comment" || (isQuoted && offset === current.end && isClosed(current)))
    return nothing;

  const isBefore = ({ end }: RedisToken) => end <= offset;
  const from = tokens.findLastIndex((token) => token.type === "end" && isBefore(token)) + 1;
  const before = tokens
    .slice(from)
    .filter((token) => token !== current && isBefore(token))
    .map(({ text }) => text.toUpperCase());

  // The words are written as those that are there already, or else as what is typed.
  const isLower = /[a-z]/.test((before.length > 0 ? tokens[from] : current)?.text ?? "");
  const toWord = (label: string): Suggestion => ({
    type: "keyword",
    label: isLower ? label.toLowerCase() : label,
  });
  const commands = schema?.commands ?? [];
  const [first] = before;
  if (first === undefined) return { ...nothing, items: commands.map(({ name }) => toWord(name)) };
  if (before.length === 1) {
    const parts = commands.filter(({ name }) => name.startsWith(`${first} `));
    const items = parts.map(({ name }) => toWord(name.slice(first.length + 1)));
    if (items.length > 0) return { ...nothing, items, isExpected: true };
  }
  const findCommand = (length: number) => {
    const name = before.slice(0, length).join(" ");
    return commands.find((command) => command.name === name);
  };
  const command = findCommand(2) ?? findCommand(1);
  if (!command) return nothing;
  const { name, options, hasKey, hasMoreKeys } = command;
  const position = before.length - name.split(" ").length;
  if (name === GET_SETTING || (name === SET_SETTING && position % 2 === 0)) {
    const items = (schema?.settings ?? []).map((label): Suggestion => ({ type: "setting", label }));
    return { ...nothing, items, isExpected: true };
  }

  const isKey = position === 0 && hasKey === true;
  const keys = isKey || hasMoreKeys ? (schema?.keys ?? []) : [];
  const keyItems = keys.map((label): Suggestion => {
    const insert = isQuoted ? `"${label}"` : quoteKey(label);
    return { type: "key", label, ...(insert !== label && { insert }) };
  });
  const words = isKey || isQuoted ? [] : options.filter((option) => !before.includes(option));
  return { ...nothing, items: [...words.map(toWord), ...keyItems], isExpected: isKey };
}

/** Whether the quotes of an argument end with it. */
function isClosed({ text }: RedisToken) {
  return /^[^"']*(?:"(?:\\[\s\S]|[^"\\])*"|'(?:\\'|(?!\\')[^'])*')$/.test(text);
}
