import { cutText, isText, MAX_ROWS, MAX_SIZE, readBinary } from "./limits.ts";
import { compareKeys } from "./redis-schema.ts";
import type { Cell, StatementResult } from "./types.ts";

/**
 * What Bun makes of a reply. What is stored comes as bytes, so a string is something that the server itself says, such as
 * "OK". In the reply to EXEC, there is an error for each command that did not work.
 */
export type Reply =
  | null
  | boolean
  | number
  | bigint
  | string
  | Buffer
  | Error
  | readonly Reply[]
  | { readonly [name: string]: Reply };

/** What shows for a reply, with the keys in its rows if it is a list of those. */
export type ReplyResult = StatementResult & { keys?: readonly Buffer[] };

/** A row of which the last values have a name, as another row can have others. */
interface Entry {
  values: readonly Reply[];
  fields: readonly (readonly [Reply, Reply])[];
}

/** The names of the columns for what is in the reply to a command, if it is a list. */
const COLUMNS: Readonly<Record<string, readonly string[]>> = {
  HKEYS: ["field"],
  HRANDFIELD: ["field", "value"],
  HSCAN: ["field", "value"],
  SDIFF: ["member"],
  SINTER: ["member"],
  SMEMBERS: ["member"],
  SRANDMEMBER: ["member"],
  SSCAN: ["member"],
  SUNION: ["member"],
  "TS.RANGE": ["time", "value"],
  "TS.REVRANGE": ["time", "value"],
  ZDIFF: ["member", "score"],
  ZINTER: ["member", "score"],
  ZRANDMEMBER: ["member", "score"],
  ZRANGE: ["member", "score"],
  ZRANGEBYLEX: ["member"],
  ZRANGEBYSCORE: ["member", "score"],
  ZREVRANGE: ["member", "score"],
  ZREVRANGEBYLEX: ["member"],
  ZREVRANGEBYSCORE: ["member", "score"],
  ZSCAN: ["member", "score"],
  ZUNION: ["member", "score"],
};
const SCANS = ["SCAN", "HSCAN", "SSCAN", "ZSCAN"];

/** The commands that list keys, which the server has in no order. */
const KEYS = ["KEYS", "SCAN"];

/** How many keys a command can list. Each is only one cell, so there can be more of them than of other rows. */
const MAX_KEYS = 10_000;

/** With more keys than this, it takes too long to put them in order. */
const MAX_SORTED = 100_000;

/** The commands that return entries of one stream, and those that do so for each stream by its key. */
const ENTRIES = ["XRANGE", "XREVRANGE", "XCLAIM"];
const STREAMS = ["XREAD", "XREADGROUP"];

/** What the server says if there is nothing else to say. */
const DONE = ["OK", "QUEUED"];

/** With more names than this, the fields of an entry are one value. */
const MAX_FIELDS = 50;

/** The numbers of Redis have up to 64 bits. A larger one can only be a fraction that has no digits after the point. */
const LARGEST_INTEGER = 2 ** 63;

/** Makes the rows that show for a reply, given the command with its arguments. */
export function toResults([command = "", ...args]: readonly string[], reply: Reply): ReplyResult[] {
  const name = command.toUpperCase();
  const columns = COLUMNS[name] ?? ["value"];
  if (typeof reply === "string" && DONE.includes(reply)) return [{}];
  if (name === "INFO" && reply instanceof Buffer) return [createTable(["field", "value"], readInfo(reply))];

  const fields = listFields(reply);
  if (fields && STREAMS.includes(name)) {
    const entries = fields.flatMap(([key, entries]) => readEntries(entries, [key]) ?? []);
    return [createEntryTable(["key", "id"], entries)];
  }
  if (fields) return [createTable(["field", "value"], fields)];
  if (!Array.isArray(reply)) return [createTable(["value"], [[reply]])];

  if (SCANS.includes(name) && Array.isArray(reply[1])) {
    const [cursor = null, found] = reply;
    const isOnlyNames = args.some((arg) => arg.toUpperCase() === "NOVALUES");
    const shown = isOnlyNames ? columns.slice(0, 1) : columns;
    const table = KEYS.includes(name)
      ? createKeyTable(found)
      : createTable(shown, chunk(found, shown.length));
    // The next scan needs it, unless this was the last one.
    return String(cursor) === "0"
      ? [table]
      : [createTable(["cursor"], [[cursor]]), { ...table, hasMore: true }];
  }
  if (KEYS.includes(name)) return [createKeyTable(reply)];
  const entries = ENTRIES.includes(name) ? readEntries(reply) : undefined;
  if (entries) return [createEntryTable(["id"], entries)];
  const maps = reply.flatMap((item) => {
    const fields = listFields(item);
    return fields ? [{ values: [], fields }] : [];
  });
  if (maps.length > 0 && maps.length === reply.length) return [createEntryTable([], maps)];
  const rows = reply.flatMap((item) => (Array.isArray(item) ? [item] : []));
  const length = rows[0]?.length ?? 0;
  if (length === 0 || rows.length < reply.length || rows.some((row) => row.length !== length)) {
    const values = reply.map((item) => [item]);
    return [createTable(columns.slice(0, 1), values)];
  }
  const names = columns.length === length ? columns : Array.from({ length }, (_, index) => String(index + 1));
  return [createTable(names, rows)];
}

/** The names and the values in a map. With a name that is not a text, Bun makes an error of it, which has them too. */
export function listFields(reply: Reply): readonly (readonly [Reply, Reply])[] | undefined {
  if (reply instanceof Error) return "reply" in reply ? (reply.reply as [Reply, Reply][]) : undefined;
  if (reply === null || typeof reply !== "object" || Array.isArray(reply) || reply instanceof Buffer) return;
  return Object.entries(reply);
}

/** Reads the entries of a stream, each with these values before its own. Returns undefined if these are not entries. */
function readEntries(reply: Reply, before: readonly Reply[] = []): Entry[] | undefined {
  if (!Array.isArray(reply) || !reply.every((entry) => Array.isArray(entry) && entry.length > 1)) return;
  return reply.map(([id, fields]) => ({
    values: [...before, id],
    // One that was deleted has none.
    fields: chunk(fields, 2) as [Reply, Reply][],
  }));
}

/** Makes a column for each of the names. An entry can have the same one more than once. */
function createEntryTable(columns: readonly string[], entries: readonly Entry[]) {
  const shown = entries.slice(0, MAX_ROWS);
  const indexes = new Map<string, number>();
  const names: string[] = [];
  const rows = shown.map(({ values, fields }) => {
    const row: Reply[] = [];
    const counts = new Map<string, number>();
    for (const [field, value] of fields) {
      const name = String(toCellText(field));
      const count = counts.get(name) ?? 0;
      counts.set(name, count + 1);
      const key = `${count} ${name}`;
      const index = indexes.get(key) ?? names.push(name) - 1;
      indexes.set(key, index);
      row[index] = value;
    }
    return { values, row };
  });
  const hasMore = entries.length > shown.length;
  if (names.length > MAX_FIELDS) {
    const all = shown.map(({ values, fields }) => [...values, fields.flat()]);
    return createTable([...columns, "fields"], all, hasMore);
  }
  const all = rows.map(({ values, row }) => [...values, ...names.map((_, index) => row[index] ?? null)]);
  return createTable([...columns, ...names], all, hasMore);
}

function createKeyTable(found: readonly Reply[]) {
  const sorted = sortKeys(found);
  const table = createTable(
    ["key"],
    sorted.map((key) => [key]),
    false,
    MAX_KEYS,
  );
  const shown = sorted.slice(0, table.rows.length);
  const keys = shown.flatMap((key) => (key instanceof Buffer ? [key] : []));
  return { ...table, keys };
}

function createTable(
  columns: readonly string[],
  found: readonly (readonly Reply[])[],
  hasMore = false,
  maxRows = MAX_ROWS,
) {
  const rows: Cell[][] = [];
  let size = 0;
  for (const row of found.slice(0, maxRows)) {
    if (size > MAX_SIZE) break;
    const cells = row.map(toCell);
    for (const cell of cells) if (typeof cell === "string") size += cell.length;
    rows.push(cells);
  }
  return { columns, rows, hasMore: hasMore || rows.length < found.length };
}

function toCell(reply: Reply): Cell {
  if (reply === null) return null;
  if (reply instanceof Buffer) return isText(reply) ? cutText(reply.toString()) : readBinary(reply);
  if (typeof reply === "number") return toNumber(reply);
  if (typeof reply === "bigint") return { number: String(reply) };
  return cutText(typeof reply === "object" ? toCellText(reply) : String(reply));
}

function toNumber(number: number): Cell {
  if (!Number.isFinite(number)) return { number: String(number).replace("Infinity", "inf").toLowerCase() };
  const isExact = !Number.isInteger(number) || Number.isSafeInteger(number);
  if (isExact || Math.abs(number) > LARGEST_INTEGER) return number;
  // Bun does not have all of its digits.
  return { number: `≈${number}` };
}

/** Writes any reply as one text. What is in a list shows as JSON. */
function toCellText(reply: Reply): string {
  const plain = toPlain(reply);
  return typeof plain === "string" ? plain : JSON.stringify(plain);
}

function toPlain(reply: Reply): unknown {
  if (reply instanceof Buffer) return isText(reply) ? reply.toString() : `x'${reply.toString("hex")}'`;
  const fields = listFields(reply);
  if (fields) return Object.fromEntries(fields.map(([name, value]) => [toCellText(name), toPlain(value)]));
  if (reply instanceof Error) return reply.message;
  if (Array.isArray(reply)) return reply.map(toPlain);
  if (typeof reply !== "number" && typeof reply !== "bigint") return reply;
  const cell = toCell(reply);
  return cell !== null && typeof cell === "object" && "number" in cell ? cell.number : cell;
}

/** Reads the lines of INFO, without the names of its sections. */
function readInfo(reply: Buffer) {
  return reply
    .toString()
    .split(/\r?\n/)
    .flatMap((line) => {
      const [, name, value] = /^([^#:][^:]*):(.*)$/.exec(line) ?? [];
      return name === undefined || value === undefined ? [] : [[name, value]];
    });
}

function sortKeys(keys: readonly Reply[]) {
  if (keys.length > MAX_SORTED) return keys;
  return keys
    .map((key) => ({ key, name: String(key) }))
    .sort((one, other) => compareKeys(one.name, other.name))
    .map(({ key }) => key);
}

function chunk(items: Reply, size: number): Reply[][] {
  if (!Array.isArray(items)) return [];
  return Array.from({ length: Math.ceil(items.length / size) }, (_, index) =>
    items.slice(index * size, (index + 1) * size),
  );
}
