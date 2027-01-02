import { readConnectionUrl } from "./connection-url.ts";
import { REDIS_COMMAND } from "./redis-command.ts";
import type { RedisRequest } from "./redis-process.ts";
import { requestAnswer } from "./server-request.ts";
import {
  DatabaseError,
  type DatabasePlace,
  type DatabaseSchema,
  type Driver,
  type QueryAnswer,
} from "./types.ts";

/** What it takes to connect to a Redis or Valkey server. */
export interface RedisOptions {
  /** A name or an address, or else the path of a socket. */
  host: string;
  port: number;
  /** Without one, it is the default user. */
  user?: string;
  password?: string;
  /** They only have numbers. */
  database: number;
  /** Without one, the connection is not encrypted. Only the second one makes sure that it is the right server. */
  sslMode?: "require" | "verify-full";
}

/** Whether the connection is encrypted, by what the URL starts with. */
const SCHEMES: Readonly<Record<string, boolean>> = {
  redis: false,
  rediss: true,
  "redis+tls": true,
  "redis+unix": false,
  valkey: false,
  valkeys: true,
  "valkey+tls": true,
  "valkey+unix": false,
  unix: false,
};

/** In the URL of a socket, its path comes after the scheme and the user. */
const SOCKET = /^((?:[a-z]+\+)?unix:\/\/(?:.*@)?)(\/[^?]*)/is;

/** The databases on a Redis or Valkey server. Each request has a process of its own, as it says there. */
export const redis: Driver<RedisOptions> = {
  name: ({ host, database }) => (database === 0 ? host : `${host}/${database}`),
  // The password is only for the server.
  describe: ({ host, port, user, database }) =>
    `${user === undefined ? "" : `${user}@`}${host}:${port}/${database}`,
  readSchema: (options, place, signal) => request<DatabaseSchema>({ kind: "schema", options }, place, signal),
  query: (options, place, query, signal) =>
    request<QueryAnswer>({ kind: "query", options, query }, place, signal),
};

/** Finds the server that a URL is for, and connects to it once. Throws a DatabaseError if that does not work. */
export async function findRedis(url: string, place: DatabasePlace) {
  const options = parseRedisUrl(url);
  await request<null>({ kind: "check", options }, place);
  return options;
}

/** Reads a URL, but leaves out the parameters that it does not know, as every program has its own. */
export function parseRedisUrl(url: string): RedisOptions {
  const found = readConnectionUrl(
    url.replace(SOCKET, (_, start, path) => start + encodeURIComponent(path)),
    Object.keys(SCHEMES),
  );
  const database = found?.database || found?.parameters.get("db") || "0";
  if (!found || !/^\d{1,9}$/.test(database)) {
    throw new DatabaseError("Enter a URL like redis://user:password@host:6379/0");
  }
  const { scheme, host, port, user, password, parameters } = found;
  return {
    host: host || "localhost",
    port: port ?? 6379,
    ...(user && { user }),
    ...(password && { password }),
    database: Number(database),
    ...(SCHEMES[scheme] && { sslMode: readSslMode(parameters) }),
  };
}

/** What is about the safety of the connection cannot be left out, so this throws if it does not know it. */
function readSslMode(parameters: URLSearchParams) {
  // As it is for programs in Python, where it can also have the name of a constant.
  const certificate = parameters.get("ssl_cert_reqs") ?? "required";
  const mode = certificate.toLowerCase().replace(/^cert_/, "");
  if (mode === "none") return "require";
  if (mode === "required") return "verify-full";
  throw new DatabaseError(`The ssl_cert_reqs cannot be '${certificate}'`);
}

function request<Answer>(content: RedisRequest, place: DatabasePlace, signal?: AbortSignal) {
  return requestAnswer<Answer>(REDIS_COMMAND, content, place, signal);
}
