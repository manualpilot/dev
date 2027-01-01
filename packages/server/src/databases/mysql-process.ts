import { isUtf8 } from "node:buffer";
import { SQL } from "bun";
import { cutText, MAX_BINARY, MAX_ROWS, MAX_SIZE, ROLLED_BACK, readNumber } from "./limits.ts";
import type { MysqlOptions } from "./mysql.ts";
import { createSchemaQuery, toSchema } from "./mysql-schema.ts";
import { runServerProcess } from "./server-process.ts";
import { isWord, splitStatements } from "./sql-tokens.ts";
import type { Cell, DatabaseResponse, QueryAnswer, StatementResult } from "./types.ts";

/** What a process gets to do: tell whether there is a server, read the schema, or run a query. */
export type MysqlRequest = { options: MysqlOptions } & (
  | { kind: "check" }
  | { kind: "schema" }
  | { kind: "query"; query: string }
);

interface Column {
  name: string;
  /** The number that the protocol has for it. */
  type: number;
  flags: number;
}

/** Some rows, or what came of a statement that has none, with the values as MySQL writes them. */
interface Result extends Array<(Buffer | null)[]> {
  /** How many rows it changed, if it has none. */
  count: number;
  /** None if it has no rows, and not only none this time. */
  columns: Column[];
}

/** Runs a text, which can have more than one result. */
type Run = (text: string) => Promise<Result[]>;

/** In seconds. */
const CONNECT_TIMEOUT = 10;

/** The setting for how many rows a SELECT returns, if it does not say that itself. MySQL would send all of them. */
const ROW_LIMIT = "sql_select_limit";
const LIMIT_ROWS = `SET SESSION ${ROW_LIMIT} = ${MAX_ROWS + 1}`;
const UNLIMIT_ROWS = `SET SESSION ${ROW_LIMIT} = DEFAULT`;

/** The first words of a statement that changes rows. One that starts with WITH can too, if it returns nothing. */
const CHANGING = ["INSERT", "UPDATE", "DELETE", "REPLACE", "LOAD", "WITH"];

/** The same for one that can change the schema. Only in MariaDB, a BEGIN can have other statements in it. */
const CHANGING_SCHEMA = /^(ALTER|CALL|CREATE|DROP|EXECUTE|IMPORT|RENAME|BEGIN NOT)\b/;

/** The same for one that a transaction can start with. A SET can have one start with any statement after it. */
const TRANSACTIONS = ["BEGIN", "START", "COMMIT", "ROLLBACK", "SET", "CALL", "EXECUTE"];

/** The types with numbers, and others that do not show as MySQL writes them. */
const NUMBERS = [0, 1, 2, 3, 4, 5, 8, 9, 13, 246];
const BITS = 16;
const ALWAYS_BINARY = [242, 255];
const MAYBE_BINARY = [249, 250, 251, 252, 253, 254];

/** The flag of a column with binary data. One with text has it too if that is compared by its bytes. */
const BINARY_FLAG = 128;

/** The error for a savepoint that is not there, or not anymore. */
const NO_SAVEPOINT = 1305;

/** The errors of a server that stops, or has too many connections already. */
const UNAVAILABLE = [1040, 1053, 1203, 1226];

export function runMysqlProcess() {
  // Bun takes this over what it is told to connect to.
  delete process.env.MARIADB_DATABASE;
  return runServerProcess(respond);
}

export function connect(options: MysqlOptions) {
  const { host, port, user, password = "", database, sslMode, allowPublicKeyRetrieval = false } = options;
  return new SQL({
    // It is the same for MySQL, but then it would use a database that nobody has asked for.
    adapter: "mariadb",
    // Without one, it takes what is missing below from a URL in the environment.
    url: "mariadb://",
    hostname: host,
    ...(host.startsWith("/") && { path: host }),
    port,
    username: user,
    password,
    ...(database !== undefined && { database }),
    tls: sslMode ?? "prefer",
    allowPublicKeyRetrieval,
    connectionTimeout: CONNECT_TIMEOUT,
    max: 1,
  });
}

export async function respond(request: MysqlRequest, signal: AbortSignal): Promise<DatabaseResponse> {
  const { options } = request;
  const sql = connect(options);
  try {
    // Without this, it would go on with another connection if it loses the one that has the transaction.
    const connection = await sql.reserve();
    const run: Run = async (text) => {
      signal.throwIfAborted();
      const result: Result | Result[] = await connection.unsafe(text).simple().raw();
      return isSingle(result) ? [result] : result;
    };
    if (request.kind === "check") return { answer: null };
    const [found] = await run("SELECT CONNECTION_ID()");
    const id = Number(found?.[0]?.[0]);
    signal.addEventListener("abort", () => void stopConnection(options, id).catch(() => {}));
    if (request.kind === "query") return { answer: await runQuery(run, request.query) };
    const hasDatabase = options.database !== undefined;
    const results = await run(createSchemaQuery(hasDatabase));
    const rows = results.map((result) => result.map((row) => row.map((value) => value?.toString() ?? "")));
    return { answer: toSchema(rows, hasDatabase) };
  } catch (error) {
    return { error: toMessage(error), ...(isUnavailable(error) && { isUnavailable: true }) };
  } finally {
    await sql.close({ timeout: 0 });
  }
}

/** Has the server end a connection with what it runs, which goes on otherwise. Only another connection can do that. */
async function stopConnection(options: MysqlOptions, id: number) {
  const sql = connect(options);
  try {
    await sql.unsafe(`KILL ${id}`).simple();
  } finally {
    await sql.close({ timeout: 0 });
  }
}

function isSingle(result: Result | Result[]): result is Result {
  return "columns" in result;
}

async function runQuery(run: Run, query: string): Promise<QueryAnswer> {
  const results: StatementResult[] = [];
  let error: string | undefined;
  let isSchemaChanged = false;
  let canHaveTransaction = false;
  let isCommitted = false;
  // A query that is about the setting gets to have it for itself.
  const isLimited = !query.toLowerCase().includes(ROW_LIMIT);
  if (isLimited) await run(LIMIT_ROWS);
  const start = performance.now();
  try {
    for (const tokens of splitStatements(query, "mysql")) {
      const text = query.slice(tokens[0]?.start, tokens.at(-1)?.end);
      const words = tokens.filter(({ type }) => type === "word");
      const [first] = words;
      canHaveTransaction ||= isWord(first, ...TRANSACTIONS);
      // After one of these, nothing is open until there is another statement that does something.
      if (isWord(first, "COMMIT", "ROLLBACK")) {
        isCommitted = !words.some((token) => isWord(token, "TO", "CHAIN"));
      } else if (!isWord(first, "SET")) isCommitted = false;

      // The limit would change the plan that these show.
      const hasPlan = isLimited && isWord(first, "EXPLAIN", "DESCRIBE", "DESC", "ANALYZE");
      if (hasPlan) await run(UNLIMIT_ROWS);
      const found = await run(text);
      if (hasPlan) await run(LIMIT_ROWS);
      // A procedure can return rows more than once.
      const withRows = found.filter(({ columns }) => columns.length > 0);
      if (withRows.length > 0) results.push(...withRows.map(readRows));
      else results.push(isWord(first, ...CHANGING) ? { changes: found.at(-1)?.count ?? 0 } : {});
      isSchemaChanged ||= CHANGING_SCHEMA.test(
        words
          .slice(0, 2)
          .map(({ text }) => text.toUpperCase())
          .join(" "),
      );
    }
  } catch (caught) {
    error = toMessage(caught);
  }
  const duration = performance.now() - start;
  if (canHaveTransaction && !isCommitted && (await isInTransaction(run))) {
    // It would be when the connection ends, but without a word.
    await run("ROLLBACK").catch(() => {});
    error ??= ROLLED_BACK;
  }
  return { results, ...(error !== undefined && { error }), duration, isSchemaChanged };
}

/** Asks MySQL whether a transaction is open. Outside of one, a savepoint is gone right after the statement. */
async function isInTransaction(run: Run) {
  try {
    await run("SAVEPOINT mp_dev; RELEASE SAVEPOINT mp_dev");
    return true;
  } catch (error) {
    return !(error instanceof SQL.MySQLError && error.errno === NO_SAVEPOINT);
  }
}

/** Reads the rows of a statement, up to as many as it can return. */
function readRows(result: Result): StatementResult {
  const { columns } = result;
  const found = result.slice(0, MAX_ROWS);
  const readers = columns.map((column, index) => findReader(column, () => found.map((row) => row[index])));
  const rows: Cell[][] = [];
  let size = 0;
  for (const row of found) {
    if (size > MAX_SIZE) break;
    const cells = row.map((value, index) => (value === null ? null : (readers[index] ?? readText)(value)));
    for (const cell of cells) if (typeof cell === "string") size += cell.length;
    rows.push(cells);
  }
  return { columns: columns.map(({ name }) => name), rows, hasMore: rows.length < result.length };
}

/** Finds how to read the values of a column. All of them show in the same way. */
function findReader({ type, flags }: Column, getValues: () => (Buffer | null | undefined)[]) {
  if (NUMBERS.includes(type)) return (value: Buffer) => readNumber(value.toString());
  if (type === BITS) return (value: Buffer) => readNumber(String(BigInt(`0x${value.toString("hex") || 0}`)));
  if (ALWAYS_BINARY.includes(type)) return readBinary;
  // MySQL does not tell the two apart here, so it depends on what is in it.
  const canBeBinary = MAYBE_BINARY.includes(type) && (flags & BINARY_FLAG) !== 0;
  return canBeBinary && getValues().some((value) => value && !isText(value)) ? readBinary : readText;
}

function readText(value: Buffer): Cell {
  return cutText(value.toString());
}

function readBinary(value: Buffer): Cell {
  return { binary: value.toString("hex", 0, MAX_BINARY), size: value.length };
}

/** Whether this can be a text, which has no control characters other than tabs and line breaks. */
function isText(value: Buffer) {
  const hasControl = value.subarray(0, 1000).some((byte) => byte < 32 && ![9, 10, 13].includes(byte));
  return !hasControl && isUtf8(value);
}

/** Whether an error is that there is no connection, or not anymore. */
function isUnavailable(error: unknown) {
  if (!(error instanceof SQL.MySQLError)) return false;
  return error.code.startsWith("ERR_MYSQL_CONNECTION_") || UNAVAILABLE.includes(error.errno ?? 0);
}

function toMessage(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}
