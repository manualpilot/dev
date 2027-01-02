import { RedisClient } from "bun";
import type { RedisOptions } from "./redis.ts";
import { readArgument } from "./redis-escapes.ts";
import { listFields, type Reply, type ReplyResult, toResults } from "./redis-replies.ts";
import { ENDLESS, readSchema } from "./redis-schema.ts";
import { splitCommands } from "./redis-tokens.ts";
import { readValues } from "./redis-values.ts";
import { runServerProcess } from "./server-process.ts";
import type { DatabaseResponse, QueryAnswer, StatementResult } from "./types.ts";

/** What a process gets to do: tell whether there is a server, read the schema, or run a query. */
export type RedisRequest = { options: RedisOptions } & (
  | { kind: "check" }
  | { kind: "schema" }
  | { kind: "query"; query: string }
);

/** In milliseconds. */
const CONNECT_TIMEOUT = 10_000;

/** What a query says that leaves a transaction open. */
const DISCARDED = "The transaction was discarded, as nothing executes it";

/** The commands that run others, which can change any key. */
const SCRIPTS = ["EVAL", "EVALSHA", "FCALL"];

/** What the error of a server starts with that cannot do anything for now. */
const UNAVAILABLE = /^(?:BUSY|CLUSTERDOWN|LOADING|MASTERDOWN|ERR max number of clients)\b/;

export function runRedisProcess() {
  return runServerProcess(respond);
}

export function connect({ host, port, user = "", password = "", sslMode }: RedisOptions) {
  const login = user || password ? `${[user, password].map(encodeURIComponent).join(":")}@` : "";
  // With a login, the URL of a socket has to have a host as well.
  const url = host.startsWith("/")
    ? `redis+unix://${login}${login && "localhost"}${encodeURI(host)}`
    : `redis://${login}${host.includes(":") ? `[${host}]` : host}:${port}`;
  return new RedisClient(url, {
    autoReconnect: false,
    connectionTimeout: CONNECT_TIMEOUT,
    ...(sslMode && { tls: { rejectUnauthorized: sslMode === "verify-full" } }),
  });
}

export async function respond(request: RedisRequest, signal: AbortSignal): Promise<DatabaseResponse> {
  const { database } = request.options;
  const client = connect(request.options);
  // The server stops what it does for a connection that ends, unless that is a script.
  signal.addEventListener("abort", () => client.close());
  try {
    signal.throwIfAborted();
    await client.connect();
    if (database !== 0) await client.send("SELECT", [database]);
    if (request.kind === "check") return { answer: null };
    if (request.kind === "query") return { answer: await runQuery(client, request.query) };
    return { answer: await readSchema(client) };
  } catch (error) {
    return { error: toMessage(error), ...(isUnavailable(error) && { isUnavailable: true }) };
  } finally {
    client.close();
  }
}

async function runQuery(client: RedisClient, query: string): Promise<QueryAnswer> {
  const results: StatementResult[] = [];
  let error: string | undefined;
  /** The commands of the transaction that is open. */
  let queued: string[][] | undefined;
  const used = new Set<string>();
  const start = performance.now();
  try {
    // None of them runs if one is not written well.
    for (const args of readCommands(query)) {
      const command = args.map(String);
      const name = command[0]?.toUpperCase() ?? "";
      used.add(name);
      const reply = await send(client, name, args.slice(1));
      if (name === "EXEC" && queued && Array.isArray(reply)) {
        const all = reply.flatMap((item, index) => toResults(queued?.[index] ?? [], item));
        // By now, the keys can have something else than they had in the transaction.
        results.push(...all.map(({ keys: _, ...result }) => result));
      } else {
        for (const result of toResults(command, reply)) results.push(await addValues(client, result));
      }
      if (name === "MULTI") queued = [];
      else if (["EXEC", "DISCARD", "RESET"].includes(name)) queued = undefined;
      else if (reply === "QUEUED") queued?.push(command);
    }
  } catch (caught) {
    error = toMessage(caught);
  }
  const duration = performance.now() - start;
  // It can be gone already, such as after an EXEC that did not work.
  const isOpen = queued !== undefined && (await client.send("DISCARD", []).then(Boolean, () => false));
  if (isOpen) error ??= DISCARDED;
  const isSchemaChanged = await canChangeKeys(client, [...used]);
  return { results, ...(error !== undefined && { error }), duration, isSchemaChanged };
}

/** Adds what the keys in a list have. */
async function addValues(client: RedisClient, { keys, ...result }: ReplyResult): Promise<StatementResult> {
  if (!keys || !("rows" in result)) return result;
  return { ...result, values: await readValues(client, keys) };
}

/** Reads the commands of a query, with the arguments as Redis gets them. */
function readCommands(query: string) {
  return splitCommands(query).map((command) => {
    const args = command.map((text) => {
      const argument = readArgument(text);
      if (!argument) throw new Error(`The quotes do not fit together in ${text}`);
      return argument;
    });
    const words = args.slice(0, 2).map((argument) => argument.toString().toUpperCase());
    const endless = ENDLESS.find((name) => name === words[0] || name === words.join(" "));
    if (endless) throw new Error(`A query cannot use ${endless}`);
    return args;
  });
}

/** Sends one command. A map that Bun cannot make an object of is a reply like the others. */
async function send(client: RedisClient, name: string, args: Buffer[]): Promise<Reply> {
  try {
    return await client.send(name, args, { buffer: true });
  } catch (error) {
    if (error instanceof Error && listFields(error)) return error;
    throw error;
  }
}

/** Whether one of these commands could have changed which keys there are, or their types. */
async function canChangeKeys(client: RedisClient, names: readonly string[]) {
  if (names.length === 0) return false;
  if (names.some((name) => SCRIPTS.includes(name))) return true;
  try {
    const found: (readonly [string, number, readonly string[]] | null)[] = await client.send("COMMAND", [
      "INFO",
      ...names,
    ]);
    return found.some((command) => command?.[2].includes("write"));
  } catch {
    // The user is not allowed to ask, or the connection is gone.
    return true;
  }
}

function isUnavailable(error: unknown) {
  if (!(error instanceof Error)) return false;
  const isLost = "code" in error && /^ERR_REDIS_CONNECTION_(?:CLOSED|TIMEOUT)$/.test(String(error.code));
  return isLost || UNAVAILABLE.test(error.message);
}

function toMessage(error: unknown) {
  if (!(error instanceof Error)) return String(error);
  // What it says then is for programs.
  return error.message.startsWith("NOAUTH ") ? "The server needs a password" : error.message;
}
