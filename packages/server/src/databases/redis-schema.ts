import type { RedisClient } from "bun";
import { escapeBytes } from "./redis-escapes.ts";
import type { DatabaseCommand, DatabaseObject, DatabaseSchema } from "./types.ts";

/** How many keys show. There can be millions of them, and the browser takes a while to show this many at once. */
const MAX_KEYS = 5000;

/** How many keys the server looks at in one step, which nothing else can run in. */
const SCAN_SIZE = 1000;

/** The start of a name that others can have too. */
const PREFIX = /^[^:]*:/;

/** What others than Redis call the types that have such a name there. */
const TYPES: Readonly<Record<string, string>> = { "ReJSON-RL": "json", "TSDB-TYPE": "timeseries" };

/** The commands that do not end, or that nothing comes back from. */
export const ENDLESS = [
  ...["MONITOR", "PSUBSCRIBE", "PSYNC", "SSUBSCRIBE", "SUBSCRIBE", "SYNC"],
  "CLIENT REPLY",
];

/** What the server knows about a command, with that about those that are a part of it. */
interface CommandDocs {
  arguments?: readonly CommandArgument[];
  subcommands?: Readonly<Record<string, CommandDocs>>;
}

/** One argument, or some of them together. */
interface CommandArgument {
  type: string;
  /** The word that says what it is. */
  token?: string;
  flags?: readonly string[];
  arguments?: readonly CommandArgument[];
}

/** Reads the keys of the database, and what the server can do. */
export async function readSchema(client: RedisClient): Promise<DatabaseSchema> {
  // Not every user is allowed to know these.
  const read = <Answer>(command: string, args: string[], otherwise: Answer): Promise<Answer> =>
    client.send(command, args).catch(() => otherwise);
  const [{ keys, hasMore }, docs, settings] = await Promise.all([
    readKeys(client),
    read<Record<string, CommandDocs>>("COMMAND", ["DOCS"], {}),
    read<Record<string, string>>("CONFIG", ["GET", "*"], {}),
  ]);
  const count = hasMore ? await read("DBSIZE", [], 0) : 0;
  const toText = (count: number) => count.toLocaleString("en");
  const more: DatabaseObject = {
    type: "group",
    name: "…",
    detail: `${toText(keys.size)} of ${toText(Math.max(count, keys.size))} keys`,
  };
  const names = [...keys.keys()].sort(compareKeys);
  const objects = await Promise.all(
    groupKeys(names).map(async (object): Promise<DatabaseObject[]> => {
      const key = object.type === "key" && keys.get(object.name);
      if (!key) return [object];
      const type = await readType(client, key);
      // One without a type is gone by now.
      return type === "none" ? [] : [{ ...object, detail: type }];
    }),
  );
  return {
    objects: [...objects.flat(), ...(hasMore ? [more] : [])],
    functions: [],
    settings: Object.keys(settings).sort(),
    keys: names,
    commands: toCommands(docs),
  };
}

/** Reads the keys by their names, as these can be between double quotes in a command. */
async function readKeys(client: RedisClient) {
  // A scan can return the same key again.
  const keys = new Map<string, Buffer>();
  let cursor = "0";
  do {
    const [next, found]: [Buffer, Buffer[]] = await client.send("SCAN", [cursor, "COUNT", SCAN_SIZE], {
      buffer: true,
    });
    for (const key of found) keys.set(escapeBytes(key), key);
    cursor = next.toString();
  } while (cursor !== "0" && keys.size < MAX_KEYS);
  const shown = new Map([...keys].slice(0, MAX_KEYS));
  return { keys: shown, hasMore: cursor !== "0" || shown.size < keys.size };
}

export async function readType(client: RedisClient, key: Buffer) {
  const type: string = await client.send("TYPE", [key]);
  return TYPES[type] ?? type;
}

/** Puts names with numbers in the order of those. */
export const { compare: compareKeys } = new Intl.Collator("en", { numeric: true });

/** Lists the prefixes that more than one key has, as far as those are the same, and then the other keys. */
export function groupKeys(names: readonly string[]): DatabaseObject[] {
  const byPrefix = Map.groupBy(names, (name) => PREFIX.exec(name)?.[0] ?? "");
  const objects = [...byPrefix].flatMap(([prefix, names]): DatabaseObject[] =>
    prefix && names.length > 1
      ? [{ type: "prefix", name: findPrefix(names) }]
      : names.map((name) => ({ type: "key", name })),
  );
  const isKey = ({ type }: DatabaseObject) => Number(type === "key");
  return objects.sort((one, other) => isKey(one) - isKey(other) || compareKeys(one.name, other.name));
}

/** Finds the longest start that all of these names have, up to a colon. */
function findPrefix([first = "", ...others]: readonly string[]) {
  let length = first.length;
  for (const name of others) {
    let same = 0;
    while (same < length && name[same] === first[same]) same++;
    length = same;
  }
  return first.slice(0, first.slice(0, length).lastIndexOf(":") + 1);
}

/** Lists what a query can do. Those that start with _ are only for the server. */
export function toCommands(docs: Readonly<Record<string, CommandDocs>>): DatabaseCommand[] {
  const list = (docs: Readonly<Record<string, CommandDocs>>): DatabaseCommand[] =>
    Object.entries(docs).flatMap(([name, command]) =>
      command.subcommands ? list(command.subcommands) : [toCommand(name, command)],
    );
  return list(docs)
    .filter(({ name }) => !name.startsWith("_") && !ENDLESS.includes(name))
    .sort((one, other) => (one.name < other.name ? -1 : 1));
}

function toCommand(name: string, docs: CommandDocs): DatabaseCommand {
  const all = listArguments(docs.arguments);
  const first = all.find((argument) => !argument.arguments);
  const keys = all.filter(({ type }) => type === "key");
  const hasKey = first?.type === "key";
  const hasMoreKeys = keys.length > (hasKey ? 1 : 0) || keys.some(({ flags }) => flags?.includes("multiple"));
  // Some are only a sign, as in "XADD key * field value".
  const options = all.flatMap(({ token }) => (token && /^[a-z]/i.test(token) ? [token.toUpperCase()] : []));
  return {
    name: name.replaceAll("|", " ").toUpperCase(),
    options: [...new Set(options)],
    ...(hasKey && { hasKey }),
    ...(hasMoreKeys && { hasMoreKeys }),
  };
}

/** With those that are a part of others, after each of them. */
function listArguments(args: readonly CommandArgument[] = []): CommandArgument[] {
  return args.flatMap((argument) => [argument, ...listArguments(argument.arguments)]);
}
