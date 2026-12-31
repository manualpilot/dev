import { open, stat } from "node:fs/promises";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { pathToFileURL } from "node:url";
import { type SqlToken, splitStatements } from "./sql-tokens.ts";
import type { Cell, DatabaseObject, DatabaseSchema, QueryResult, StatementResult } from "./types.ts";

/**
 * What a process gets to do, as JSON in its input: tell whether there is a database, read the schema, or run a query. The
 * file is the absolute path of the database.
 */
export type SqliteRequest = { file: string } & (
  | { kind: "check" }
  | { kind: "schema" }
  | { kind: "query"; query: string }
);

/** What it answers, as JSON in its output. */
export type SqliteResponse = { answer: SqliteAnswer } | { error: string };

/** For a check, this is null. */
export type SqliteAnswer = DatabaseSchema | QueryAnswer | null;

export type QueryAnswer = QueryResult & { isSchemaChanged: boolean };

/** What the file of a database starts with. */
const HEADER = "SQLite format 3\0";

/** How many rows a statement can return. */
const MAX_ROWS = 1000;

/** In characters. A longer text is cut off. */
const MAX_TEXT = 10_000;

/** In characters. A statement returns no more rows after this many. */
const MAX_SIZE = 10_000_000;

/** In bytes. Of longer binary data, only this much shows. */
const MAX_BINARY = 32;

/** In milliseconds. This is how long it waits for others that write to the database. */
const BUSY_TIMEOUT = 5000;

/** The statements that change rows. One that starts with WITH can too, if it returns nothing. */
const CHANGING = ["INSERT", "UPDATE", "DELETE", "REPLACE", "WITH"];

/** The groups that the objects of a database are in, by the type that SQLite has for those. */
const GROUPS = [
  { type: "table", name: "Tables" },
  { type: "view", name: "Views" },
  { type: "index", name: "Indexes" },
  { type: "trigger", name: "Triggers" },
] as const;

/**
 * Answers one request about an SQLite database. SQLite does its work right where it is called, so in the server a slow
 * query would keep everyone waiting, and nothing could stop it. The process can also be in a sandbox, which has other
 * files than the server.
 */
export async function runSqliteProcess() {
  const request: SqliteRequest = await Bun.stdin.json();
  const { file } = request;
  const error = await findFileError(file, request.kind === "check");
  // What a query attaches is found from here.
  if (error === undefined) process.chdir(dirname(file));
  const response = error === undefined ? respond(request) : { error };
  await Bun.write(Bun.stdout, JSON.stringify(response));
}

/** Finds why a file cannot be used. SQLite itself only says that it cannot open it. */
async function findFileError(file: string, withContent: boolean) {
  const stats = await stat(file).catch(() => null);
  if (!stats) return `There is no file '${file}'`;
  if (!stats.isFile()) return `'${file}' is not a file`;
  if (!withContent) return;
  try {
    const handle = await open(file);
    const { buffer, bytesRead } = await handle.read(Buffer.alloc(HEADER.length), 0, HEADER.length, 0);
    await handle.close();
    // An empty file is a database without any tables.
    if (bytesRead > 0 && buffer.toString("latin1") !== HEADER) return `'${file}' is not an SQLite database`;
  } catch {
    return `The server cannot read '${file}'`;
  }
}

export function respond(request: SqliteRequest): SqliteResponse {
  if (request.kind === "check") return { answer: null };
  try {
    const url = pathToFileURL(request.file);
    // Otherwise it makes a new database if there is none.
    url.searchParams.set("mode", "rw");
    const db = new DatabaseSync(url, { timeout: BUSY_TIMEOUT });
    try {
      return { answer: request.kind === "schema" ? readSchema(db) : runQuery(db, request.query) };
    } finally {
      db.close();
    }
  } catch (error) {
    return { error: toMessage(error) };
  }
}

function readSchema(db: DatabaseSync): DatabaseSchema {
  const names = (sql: string) => {
    const statement = db.prepare(sql);
    statement.setReturnArrays(true);
    return (statement.all() as unknown as string[][]).map(([name = ""]) => name);
  };
  // Those that SQLite keeps for itself are left out, also what a virtual table has its data in.
  const objects = db
    .prepare(
      `SELECT type, name, tbl_name AS "table" FROM sqlite_schema
       WHERE name NOT LIKE 'sqlite\\_%' ESCAPE '\\'
         AND name NOT IN (SELECT name FROM pragma_table_list WHERE schema = 'main' AND type = 'shadow')
       ORDER BY name COLLATE NOCASE`,
    )
    .all() as unknown as { type: string; name: string; table: string }[];
  const listColumns = db.prepare(
    // A virtual table can have columns that only show when they are asked for, which are the ones with a 1.
    `SELECT name, type, pk FROM pragma_table_xinfo(?) WHERE hidden != 1 ORDER BY cid`,
  );
  const toColumns = (table: string): DatabaseObject[] => {
    try {
      const columns = listColumns.all(table) as unknown as { name: string; type: string; pk: number }[];
      return columns.map(({ name, type, pk }) => ({
        type: "column",
        name,
        ...(type && { detail: type }),
        ...(pk > 0 && { isKey: true as const }),
      }));
    } catch {
      // Such as for a view of a table that is gone, or a virtual table that needs an extension.
      return [];
    }
  };

  const groups = GROUPS.map(({ type, name }): DatabaseObject => {
    const members = objects.filter((object) => object.type === type);
    const children = members.map(({ name, table }): DatabaseObject => {
      if (type === "table" || type === "view") return { type, name, children: toColumns(name) };
      return { type, name, detail: table };
    });
    return { type: "group", name, children };
  });
  return {
    objects: groups.filter(({ children }) => children?.length),
    // Some are operators, such as "->", or not for others to use.
    functions: names("SELECT DISTINCT name FROM pragma_function_list ORDER BY name").filter(
      (name) => /^[a-z]\w*$/i.test(name) && !name.startsWith("sqlite_"),
    ),
    settings: names("SELECT name FROM pragma_pragma_list ORDER BY name"),
  };
}

function runQuery(db: DatabaseSync, query: string): QueryAnswer {
  const readVersion = () => Object.values(db.prepare("PRAGMA schema_version").get() ?? {})[0];
  const version = readVersion();
  const results: StatementResult[] = [];
  let error: string | undefined;
  const start = performance.now();
  try {
    for (const statement of splitStatements(query)) results.push(runStatement(db, query, statement));
  } catch (caught) {
    error = toMessage(caught);
  }
  const duration = performance.now() - start;
  if (db.isTransaction) {
    // It would be when the process ends, but without a word.
    db.exec("ROLLBACK");
    error ??= "The transaction was rolled back, as nothing commits it";
  }
  return {
    results,
    ...(error !== undefined && { error }),
    duration,
    isSchemaChanged: readVersion() !== version,
  };
}

function runStatement(db: DatabaseSync, query: string, tokens: readonly SqlToken[]): StatementResult {
  const [first, last] = [tokens[0], tokens.at(-1)];
  const statement = db.prepare(query.slice(first?.start, last?.end));
  const columns = statement.columns().map(({ name }) => name);
  if (columns.length === 0) {
    const { changes } = statement.run();
    // For any other statement, this is still the number of the one before.
    return CHANGING.includes(first?.text.toUpperCase() ?? "") ? { changes: Number(changes) } : {};
  }
  // Two columns can have the same name, and numbers can be too large for JavaScript.
  statement.setReturnArrays(true);
  statement.setReadBigInts(true);
  const rows: Cell[][] = [];
  let size = 0;
  for (const row of statement.iterate() as Iterable<unknown>) {
    if (rows.length === MAX_ROWS || size > MAX_SIZE) return { columns, rows, hasMore: true };
    const cells = (row as unknown[]).map(toCell);
    for (const cell of cells) if (typeof cell === "string") size += cell.length;
    rows.push(cells);
  }
  return { columns, rows, hasMore: false };
}

export function toCell(value: unknown): Cell {
  if (typeof value === "bigint") {
    return Number.isSafeInteger(Number(value)) ? Number(value) : { number: String(value) };
  }
  if (typeof value === "number") {
    // The integers are all above, so this one is not, although it looks like it.
    if (Number.isInteger(value) && Math.abs(value) < 1e21) return { number: value.toFixed(1) };
    return Number.isFinite(value) ? value : { number: String(value) };
  }
  if (value instanceof Uint8Array) {
    return { binary: Buffer.from(value.subarray(0, MAX_BINARY)).toString("hex"), size: value.length };
  }
  if (typeof value === "string") return value.length > MAX_TEXT ? `${value.slice(0, MAX_TEXT)}…` : value;
  return null;
}

function toMessage(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}
