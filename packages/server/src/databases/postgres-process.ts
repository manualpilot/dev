import { createInterface } from "node:readline";
import { SQL } from "bun";
import { cutText, MAX_BINARY, MAX_ROWS, MAX_SIZE, ROLLED_BACK } from "./limits.ts";
import type { PostgresOptions } from "./postgres.ts";
import { SCHEMA_QUERY, toSchema } from "./postgres-schema.ts";
import { isWord, type SqlToken, splitStatements } from "./sql-tokens.ts";
import type { Cell, DatabaseResponse, QueryAnswer, StatementResult } from "./types.ts";

/**
 * What a process gets to do, as JSON in the first line of its input: tell whether there is a database, read the schema,
 * or run a query. It stops when the input ends.
 */
export type PostgresRequest = { options: PostgresOptions } & (
  | { kind: "check" }
  | { kind: "schema" }
  | { kind: "query"; query: string }
);

/** What came of one statement, with the values as Postgres writes them. */
interface Result extends Array<(Buffer | null)[]> {
  /** What Postgres says that it has done, such as "INSERT". */
  command: string | null;
  count: number;
  /** None if it has no rows, and not only none this time. The type is the id of it. */
  columns: { name: string; type: number }[];
}

type Run = (text: string) => Promise<Result>;

/** In seconds. */
const CONNECT_TIMEOUT = 10;

/** In milliseconds. This is how long it can take to stop a query. */
const STOP_TIMEOUT = 2000;

/** How many rows it asks for at a time. */
const BATCH = 200;

const CURSOR = "mp_dev_rows";
const FETCH = `FETCH ${BATCH} FROM ${CURSOR}`;

/** What Postgres says after a statement that changes rows. */
const CHANGING = ["INSERT", "UPDATE", "DELETE", "MERGE"];

/** The same for one that can change the schema. A SELECT without columns makes a table. */
const CHANGING_SCHEMA = /^(ALTER|CALL|CREATE|DO|DROP|IMPORT|SELECT)\b/;

/** The words that a statement starts with if a transaction can start or end with it. */
const TRANSACTIONS = ["BEGIN", "START", "COMMIT", "END", "ROLLBACK", "ABORT", "PREPARE"];

/** The types with numbers, and others that do not show as Postgres writes them, by their ids. */
const NUMBERS = [20, 21, 23, 26, 700, 701, 1700];
const BOOLEAN = 16;
const BINARY = 17;

/** The error for what only works in a transaction. */
const NO_TRANSACTION = "25P01";

/** The errors of a server that stops, starts, or has too many connections already. */
const UNAVAILABLE = ["57P01", "57P02", "57P03", "53300"];

/**
 * Answers one request about a Postgres database. It is a process of its own as it can be in a sandbox, which can connect
 * to other places than the server, and as nobody knows how large the rows are.
 */
export async function runPostgresProcess() {
  const stopping = new AbortController();
  const lines = createInterface({ input: process.stdin });
  const request = await new Promise<PostgresRequest>((resolve) => {
    lines.once("line", (line) => resolve(JSON.parse(line)));
    lines.once("close", () => {
      stopping.abort();
      setTimeout(() => process.exit(1), STOP_TIMEOUT);
    });
  });
  await Bun.write(Bun.stdout, JSON.stringify(await respond(request, stopping.signal)));
  process.exit();
}

export function connect(options: PostgresOptions) {
  const { host, port, user, password = "", database, sslMode, channelBinding, settings } = options;
  return new SQL({
    adapter: "postgres",
    hostname: host,
    // It is the directory of a socket then.
    ...(host.startsWith("/") && { path: host }),
    port,
    username: user,
    password,
    database,
    tls: sslMode ?? "prefer",
    channelBinding,
    connection: { application_name: "mp-dev", ...(settings !== undefined && { options: settings }) },
    connectionTimeout: CONNECT_TIMEOUT,
    max: 1,
  });
}

export async function respond(request: PostgresRequest, signal: AbortSignal): Promise<DatabaseResponse> {
  const sql = connect(request.options);
  try {
    // Without this, it would go on with another connection if it loses the one that has the transaction.
    const connection = await sql.reserve();
    const run: Run = async (text) => {
      signal.throwIfAborted();
      const query = connection.unsafe(text).simple().raw();
      const cancel = () => void query.cancel();
      signal.addEventListener("abort", cancel);
      try {
        const result: Result | Result[] = await query;
        // Some have more than one, such as those with a rule. The last one is that of the statement itself.
        return isSingle(result) ? result : (result.at(-1) as Result);
      } finally {
        signal.removeEventListener("abort", cancel);
      }
    };
    if (request.kind === "check") return { answer: null };
    if (request.kind === "query") return { answer: await runQuery(run, request.query) };
    const [row] = await run(SCHEMA_QUERY);
    return { answer: toSchema(JSON.parse(String(row?.[0]))) };
  } catch (error) {
    return { error: toMessage(error), ...(isUnavailable(error) && { isUnavailable: true }) };
  } finally {
    await sql.close({ timeout: 0 });
  }
}

function isSingle(result: Result | Result[]): result is Result {
  return "command" in result;
}

async function runQuery(run: Run, query: string): Promise<QueryAnswer> {
  const results: StatementResult[] = [];
  let error: string | undefined;
  let isSchemaChanged = false;
  let hasTransaction = false;
  const start = performance.now();
  try {
    for (const tokens of splitStatements(query, "postgres")) {
      const text = query.slice(tokens[0]?.start, tokens.at(-1)?.end);
      if (canHaveCursor(tokens)) {
        results.push(await readRows(run, text, hasTransaction));
        continue;
      }
      const result = await run(text);
      const { command, count, columns } = result;
      if (columns.length > 0) {
        const rows = collectRows(result);
        rows.add(result);
        results.push(rows.finish());
      } else {
        results.push(CHANGING.includes(command ?? "") ? { changes: count } : {});
        isSchemaChanged ||= CHANGING_SCHEMA.test(command ?? "");
      }
      if (isWord(tokens[0], ...TRANSACTIONS)) hasTransaction = await isInTransaction(run);
    }
  } catch (caught) {
    error = toMessage(caught);
  }
  const duration = performance.now() - start;
  if (hasTransaction) {
    // It would be when the connection ends, but without a word.
    await run("ROLLBACK").catch(() => {});
    error ??= ROLLED_BACK;
  }
  return { results, ...(error !== undefined && { error }), duration, isSchemaChanged };
}

/** Whether a statement only returns rows, so that it can have a cursor. It does not matter if one that could is missed. */
function canHaveCursor(tokens: readonly SqlToken[]) {
  const [first] = tokens;
  if (first?.text !== "(" && !isWord(first, "SELECT", "VALUES", "TABLE", "WITH")) return false;
  return !tokens.some((token) => isWord(token, "INTO", "INSERT", "UPDATE", "DELETE", "MERGE"));
}

/** Runs a statement with a cursor, as Postgres would send all of its rows otherwise. */
async function readRows(run: Run, text: string, hasTransaction: boolean) {
  const declare = `DECLARE ${CURSOR} NO SCROLL CURSOR FOR ${text}; ${FETCH}`;
  try {
    let batch = await run(hasTransaction ? declare : `BEGIN; ${declare}`);
    const rows = collectRows(batch);
    while (rows.add(batch) && batch.length === BATCH) batch = await run(FETCH);
    await run(hasTransaction ? `CLOSE ${CURSOR}` : "COMMIT");
    return rows.finish();
  } catch (error) {
    if (!hasTransaction) await run("ROLLBACK").catch(() => {});
    throw error;
  }
}

/** Collects the rows of a statement, up to as many as it can return. */
function collectRows({ columns }: Result) {
  const rows: Cell[][] = [];
  let size = 0;
  let hasMore = false;
  return {
    /** Returns whether there is room for others. */
    add: (batch: Result) => {
      for (const row of batch) {
        hasMore = rows.length === MAX_ROWS || size > MAX_SIZE;
        if (hasMore) break;
        const cells = row.map((value, index) => toCell(value, columns[index]?.type));
        for (const cell of cells) if (typeof cell === "string") size += cell.length;
        rows.push(cells);
      }
      return !hasMore;
    },
    finish: (): StatementResult => ({ columns: columns.map(({ name }) => name), rows, hasMore }),
  };
}

/** Asks Postgres whether a transaction is open, as many statements can start or end one. */
async function isInTransaction(run: Run) {
  try {
    await run("SAVEPOINT mp_dev; RELEASE mp_dev");
    return true;
  } catch (error) {
    return !(error instanceof SQL.PostgresError && error.errno === NO_TRANSACTION);
  }
}

function toCell(value: Buffer | null, type?: number): Cell {
  if (value === null) return null;
  const text = value.toString();
  if (type === BOOLEAN) return text === "t" ? "true" : "false";
  if (type !== undefined && NUMBERS.includes(type)) {
    const number = Number(text);
    // Such as for 1.50, or for one that is too large for JavaScript.
    return Number.isFinite(number) && String(number) === text ? number : { number: text };
  }
  // It can also have another format, if a query changes that.
  if (type === BINARY && text.startsWith("\\x")) {
    return { binary: text.slice(2, 2 + MAX_BINARY * 2), size: (text.length - 2) / 2 };
  }
  return cutText(text);
}

/** Whether an error is that there is no connection, or not anymore. */
function isUnavailable(error: unknown) {
  if (!(error instanceof SQL.PostgresError)) return false;
  return error.code.startsWith("ERR_POSTGRES_CONNECTION_") || UNAVAILABLE.includes(String(error.errno));
}

function toMessage(error: unknown) {
  if (!(error instanceof SQL.PostgresError)) return error instanceof Error ? error.message : String(error);
  if (error.code === "ERR_POSTGRES_COPY_NOT_SUPPORTED") return "COPY only works with files here";
  return [error.message, error.detail, error.hint].filter(Boolean).join("\n");
}
