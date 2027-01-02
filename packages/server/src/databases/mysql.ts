import { userInfo } from "node:os";
import { readConnectionUrl } from "./connection-url.ts";
import { MYSQL_COMMAND } from "./mysql-command.ts";
import type { MysqlRequest } from "./mysql-process.ts";
import { requestAnswer } from "./server-request.ts";
import {
  DatabaseError,
  type DatabasePlace,
  type DatabaseSchema,
  type Driver,
  type QueryAnswer,
} from "./types.ts";

type SslMode = "disable" | "prefer" | "require" | "verify-ca" | "verify-full";

/** What it takes to connect to a MySQL or MariaDB server. */
export interface MysqlOptions {
  /** A name or an address, or else the path of a socket. */
  host: string;
  port: number;
  user: string;
  password?: string;
  /** Without one, all databases on the server are there, and the names of tables have to start with that of theirs. */
  database?: string;
  sslMode?: SslMode;
  /** Whether to ask the server for its key if there is no TLS. Someone in between could send another one. */
  allowPublicKeyRetrieval?: true;
}

/** With the names that MySQL has for them, and those that other programs have. */
const SSL_MODES: Readonly<Record<string, SslMode>> = {
  disable: "disable",
  disabled: "disable",
  prefer: "prefer",
  preferred: "prefer",
  require: "require",
  required: "require",
  verify_ca: "verify-ca",
  verify_full: "verify-full",
  verify_identity: "verify-full",
};

/** The databases on a MySQL or MariaDB server. Each request has a process of its own, as it says there. */
export const mysql: Driver<MysqlOptions> = {
  name: ({ host, database }) => database ?? host,
  // The password is only for the server.
  describe: ({ host, port, user, database }) =>
    `${user}@${host}:${port}${database === undefined ? "" : `/${database}`}`,
  readSchema: (options, place, signal) => request<DatabaseSchema>({ kind: "schema", options }, place, signal),
  query: (options, place, query, signal) =>
    request<QueryAnswer>({ kind: "query", options, query }, place, signal),
};

/** Finds the server that a URL is for, and connects to it once. Throws a DatabaseError if that does not work. */
export async function findMysql(url: string, place: DatabasePlace) {
  const options = parseMysqlUrl(url);
  await request<null>({ kind: "check", options }, place);
  return options;
}

/** Reads a URL, but leaves out the parameters that it does not know, as every program has its own. */
export function parseMysqlUrl(url: string): MysqlOptions {
  const found = readConnectionUrl(url, ["mysql", "mariadb"]);
  if (!found) throw new DatabaseError("Enter a URL like mysql://user:password@host:3306/database");
  const { host, port, user, password, database } = found;
  // The same one can be "ssl-mode", "sslMode" or "ssl_mode".
  const parameters = new Map(
    [...found.parameters].map(([name, value]) => [name.toLowerCase().replace(/[-_]/g, ""), value]),
  );
  const sslMode = readSslMode(parameters);
  return {
    host: parameters.get("socket") || host || "localhost",
    port: port ?? 3306,
    user: user || userInfo().username,
    ...(password && { password }),
    ...(database && { database }),
    ...(sslMode && { sslMode }),
    ...(parameters.get("allowpublickeyretrieval") === "true" && { allowPublicKeyRetrieval: true }),
  };
}

/** What is about the safety of the connection cannot be left out, so this throws if it does not know it. */
function readSslMode(parameters: ReadonlyMap<string, string>): SslMode | undefined {
  const mode = parameters.get("sslmode");
  if (mode !== undefined) {
    const known = SSL_MODES[mode.toLowerCase().replaceAll("-", "_")];
    if (!known) throw new DatabaseError(`The ssl-mode cannot be '${mode}'`);
    return known;
  }
  const ssl = parameters.get("ssl");
  if (ssl === undefined) return;
  if (["true", "1"].includes(ssl)) return "require";
  if (["false", "0"].includes(ssl)) return "disable";
  try {
    // Programs in JavaScript have an object here, and verify the certificate unless that says not to.
    const { rejectUnauthorized = true } = JSON.parse(ssl);
    return rejectUnauthorized ? "verify-full" : "require";
  } catch {
    throw new DatabaseError(`The ssl cannot be '${ssl}'`);
  }
}

function request<Answer>(content: MysqlRequest, place: DatabasePlace, signal?: AbortSignal) {
  return requestAnswer<Answer>(MYSQL_COMMAND, content, place, signal);
}
