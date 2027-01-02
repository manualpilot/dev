import { userInfo } from "node:os";
import { readConnectionUrl } from "./connection-url.ts";
import { POSTGRES_COMMAND } from "./postgres-command.ts";
import type { PostgresRequest } from "./postgres-process.ts";
import { requestAnswer } from "./server-request.ts";
import {
  DatabaseError,
  type DatabasePlace,
  type DatabaseSchema,
  type Driver,
  type QueryAnswer,
} from "./types.ts";

const SSL_MODES = ["disable", "allow", "prefer", "require", "verify-ca", "verify-full"] as const;
const CHANNEL_BINDINGS = ["disable", "prefer", "require"] as const;

/** What it takes to connect to a Postgres database. */
export interface PostgresOptions {
  /** A name or an address, or else the directory of a socket. */
  host: string;
  port: number;
  user: string;
  password?: string;
  database: string;
  sslMode?: (typeof SSL_MODES)[number];
  channelBinding?: (typeof CHANNEL_BINDINGS)[number];
  /** Those that the connection starts with, as in "-c search_path=app". */
  settings?: string;
}

/** The databases on a Postgres server. Each request has a process of its own, as it says there. */
export const postgres: Driver<PostgresOptions> = {
  name: ({ database }) => database,
  // The password is only for the server.
  describe: ({ host, port, user, database }) => `${user}@${host}:${port}/${database}`,
  readSchema: (options, place, signal) => request<DatabaseSchema>({ kind: "schema", options }, place, signal),
  query: (options, place, query, signal) =>
    request<QueryAnswer>({ kind: "query", options, query }, place, signal),
};

/** Finds the database that a URL is for, and connects to it once. Throws a DatabaseError if that does not work. */
export async function findPostgres(url: string, place: DatabasePlace) {
  const options = parseConnectionUrl(url);
  await request<null>({ kind: "check", options }, place);
  return options;
}

/** Reads a URL as psql does, but leaves out the parameters that it does not know, as other programs have their own. */
export function parseConnectionUrl(url: string): PostgresOptions {
  const found = readConnectionUrl(url, ["postgres", "postgresql"]);
  if (!found) throw new DatabaseError("Enter a URL like postgres://user:password@host:5432/database");
  const { host, port, password, database, parameters } = found;
  const user = found.user || userInfo().username;
  const pick = <Value extends string>(name: string, values: readonly Value[]) => {
    const value = parameters.get(name);
    if (value === null) return;
    const known = values.find((other) => other === value);
    if (!known) throw new DatabaseError(`The ${name} cannot be '${value}'`);
    return known;
  };
  const sslMode = pick("sslmode", SSL_MODES);
  const channelBinding = pick("channel_binding", CHANNEL_BINDINGS);
  const settings = parameters.get("options");
  return {
    host: host || parameters.get("host") || "localhost",
    port: port ?? Number(parameters.get("port") ?? 5432),
    user,
    ...(password && { password }),
    database: database || user,
    ...(sslMode && { sslMode }),
    ...(channelBinding && { channelBinding }),
    ...(settings && { settings }),
  };
}

function request<Answer>(content: PostgresRequest, place: DatabasePlace, signal?: AbortSignal) {
  return requestAnswer<Answer>(POSTGRES_COMMAND, content, place, signal);
}
