import type { RedisClient } from "bun";
import { cutText, isText, MAX_BINARY, MAX_SIZE, MAX_TEXT } from "./limits.ts";
import { READS } from "./redis-reads.ts";
import { type Reply, toResults } from "./redis-replies.ts";
import { readType } from "./redis-schema.ts";
import type { Cell, DatabaseTable } from "./types.ts";

/** How many fields, members or entries of a key show. */
const MAX_ITEMS = 100;

/** How many keys are read at once. */
const BATCH_SIZE = 1000;

/** In bytes. Once the values together have more than this, no others are read. */
const MAX_READ = 50_000_000;

/** What is in the place of all that does not show. */
const MORE = "…";

type Value = Cell | DatabaseTable;

/** What a key has, with how many bytes came for it. */
type Found = readonly [value: Value, size: number];

/** Reads what each of these keys has. All of it together is not too much for one answer. */
export async function readValues(client: RedisClient, keys: readonly Buffer[]) {
  const maxText = Math.min(MAX_TEXT, Math.floor(MAX_SIZE / keys.length));
  const values: Value[] = [];
  let total = 0;
  for (let start = 0; start < keys.length; start += BATCH_SIZE) {
    const batch = keys.slice(start, start + BATCH_SIZE);
    const found =
      total > MAX_READ
        ? batch.map((): Found => [MORE, 0])
        : await Promise.all(batch.map((key) => readValue(client, key, maxText).catch(toMessage)));
    for (const [value, size] of found) {
      values.push(value);
      total += size;
    }
  }
  return values;
}

async function readValue(client: RedisClient, key: Buffer, maxText: number): Promise<Found> {
  const type = await readType(client, key);
  // It is gone by now.
  if (type === "none") return [null, 0];
  if (type === "string") return [await readString(client, key, maxText), maxText];
  const read = READS[type];
  // There is no command that shows what is in it.
  if (!read) return [type, 0];
  // With one more, it is known whether there are more than show.
  const [command, ...rest] = read(MAX_ITEMS + 1);
  const reply: Reply = await client.send(command, [key, ...rest], { buffer: true });
  if (reply instanceof Buffer) return [cutText(reply.toString(), maxText), reply.length];
  // Before that, there can be the cursor of a scan.
  const table = toResults([command], reply).at(-1);
  return [table && "rows" in table ? cutTable(table, maxText) : null, countBytes(reply)];
}

/** Reads no more of a string than what shows, as it can have up to 512 MB. */
async function readString(client: RedisClient, key: Buffer, maxText: number): Promise<Cell> {
  const bytes: Buffer = await client.send("GETRANGE", [key, 0, maxText], { buffer: true });
  const isWhole = bytes.length <= maxText;
  // It can end within a character.
  const shown = isWhole
    ? bytes
    : bytes.subarray(
        0,
        bytes.findLastIndex((byte) => byte >> 6 !== 0b10),
      );
  if (isText(shown)) return isWhole ? shown.toString() : shown.toString() + MORE;
  const size: number = isWhole ? bytes.length : await client.send("STRLEN", [key]);
  return { binary: bytes.toString("hex", 0, MAX_BINARY), size };
}

/** Leaves out the rows that are too many, or that come after so much text. */
function cutTable({ columns, rows, hasMore }: DatabaseTable, maxText: number): DatabaseTable {
  const shown: Cell[][] = [];
  let length = 0;
  for (const row of rows.slice(0, MAX_ITEMS)) {
    if (length > maxText) break;
    const cells = row.map((cell) => (typeof cell === "string" ? cutText(cell, maxText) : cell));
    length += JSON.stringify(cells).length;
    shown.push(cells);
  }
  return { columns, rows: shown, hasMore: hasMore || shown.length < rows.length };
}

function countBytes(reply: Reply): number {
  if (reply instanceof Buffer) return reply.length;
  return Array.isArray(reply) ? reply.reduce<number>((sum, item) => sum + countBytes(item), 0) : 0;
}

/** Such as that the user is not allowed to read it. */
function toMessage(error: unknown): Found {
  return [error instanceof Error ? error.message : String(error), 0];
}
