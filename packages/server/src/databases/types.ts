import type { Run } from "../run.ts";

/** The kinds of databases with queries in SQL. MariaDB is one for MySQL. */
export type SqlKind = "sqlite" | "postgres" | "mysql";

/** The kinds of databases that can be a data source. Valkey is one for Redis. */
export type DatabaseKind = SqlKind | "redis";

/** Something in a database that has a name, or a group of those. */
export interface DatabaseObject {
  type: "schema" | "group" | "table" | "view" | "index" | "trigger" | "column" | "prefix" | "key";
  /** That of a key or a prefix is written as it can be between double quotes in a command for Redis. */
  name: string;
  /** What else there is to know, such as the type of a column or a key, or the table that an index is for. */
  detail?: string;
  /** Whether this is a column of the primary key. */
  isKey?: true;
  /** Whether this is a schema that can be left out before the names of what is in it. */
  isDefault?: true;
  children?: readonly DatabaseObject[];
}

/** A command that Redis knows. */
export interface DatabaseCommand {
  /** In uppercase. One that is a part of another has the name of that before its own, as in "CONFIG GET". */
  name: string;
  /** The words that can be in it after that, such as "COUNT". */
  options: readonly string[];
  /** Whether the first argument is a key. */
  hasKey?: true;
  /** Whether there can be keys after the first argument. */
  hasMoreKeys?: true;
}

/** What a query can be about. */
export interface DatabaseSchema {
  /** As a tree, in the order that they show in. */
  objects: readonly DatabaseObject[];
  /** The names of the functions that a query can call. */
  functions: readonly string[];
  /** The names of the settings that it can change. In SQLite, these are the pragmas. */
  settings: readonly string[];
  /** The names of the keys, if this is for Redis. Those with a prefix that others have too are only here. */
  keys?: readonly string[];
  /** What a query can do, if this is for Redis. */
  commands?: readonly DatabaseCommand[];
  /** Whether the server is MariaDB, if this is for MySQL. */
  isMariaDb?: true;
}

/** A value in a row. Numbers that JSON cannot have as they are come as text, and binary data as hexadecimal digits. */
export type Cell = null | string | number | { number: string } | { binary: string; size: number };

export interface DatabaseTable {
  columns: readonly string[];
  rows: readonly (readonly Cell[])[];
  /** Whether there are more rows than these. */
  hasMore: boolean;
}

/** What came of one statement: rows, or else how many of them it changed, if it is one that can do that. */
export type StatementResult =
  | (DatabaseTable & {
      /** What each of the rows has, if they are keys. It is a table for a type with more than one value. */
      values?: readonly (Cell | DatabaseTable)[];
    })
  | { changes?: number };

/** What came of a query, which can have more than one statement. */
export interface QueryResult {
  /** Those of the statements that worked, up to the first one that did not. */
  results: readonly StatementResult[];
  /** Why the other statements did not run. */
  error?: string;
  /** How long it took, in milliseconds. */
  duration: number;
}

/** What came of a query, with whether the schema is another one than before. */
export type QueryAnswer = QueryResult & { isSchemaChanged: boolean };

/**
 * What a process that uses a database for the server answers, as JSON in its output. It is null if the request was only to
 * find out whether there is a database.
 */
export type DatabaseResponse =
  { answer: DatabaseSchema | QueryAnswer | null } | { error: string; isUnavailable?: boolean };

/** What went wrong with a database, in words that are for the user. */
export class DatabaseError extends Error {
  constructor(
    message: string,
    /** Whether it could not be reached, which says nothing about what is in it. */
    readonly isUnavailable = false,
  ) {
    super(message);
  }
}

/** The session that a database is opened for. */
export interface DatabasePlace {
  /** The directory with its files. */
  worktree: string;
  /** Starts commands for it. */
  run: Run;
  isSandboxed: boolean;
}

/**
 * What the server can do with one kind of database. The options are what it takes to open one, and are kept as JSON. All
 * sessions of a workspace have the same ones, but they can lead to something else in the worktree of each.
 */
export interface Driver<Options> {
  /** What a data source is called until someone gives it another name. */
  name: (options: Options) => string;
  /** What tells a database from others with the same name. */
  describe: (options: Options) => string;
  readSchema: (options: Options, place: DatabasePlace, signal: AbortSignal) => Promise<DatabaseSchema>;
  /** Stops when the signal says so. */
  query: (options: Options, place: DatabasePlace, text: string, signal: AbortSignal) => Promise<QueryAnswer>;
}
