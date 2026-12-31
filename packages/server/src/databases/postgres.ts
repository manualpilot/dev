import { userInfo } from "node:os";
import { getServerCommand } from "../sandbox/bubblewrap.ts";
import { readAnswer } from "./answers.ts";
import { POSTGRES_COMMAND } from "./postgres-command.ts";
import type { PostgresRequest } from "./postgres-process.ts";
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

/** A password can have any character in it, also those that should be written in another way. */
const CONNECTION_URL =
  /^postgres(?:ql)?:\/\/(?:(?<user>[^:@/?]*)(?::(?<password>.*?))?@)?(?<host>\[[^\]@]*\]|[^:@/?,]*)(?::(?<port>\d{1,5}))?(?:\/(?<database>[^@/?]*))?(?:\?(?<parameters>.*))?$/is;

/** The databases on a Postgres server. Each request has a process of its own, as it says there. */
export const postgres: Driver<PostgresOptions> = {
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
  const { user, password, host, port, database, parameters } = CONNECTION_URL.exec(url)?.groups ?? {};
  if (host === undefined) {
    throw new DatabaseError("Enter a URL like postgres://user:password@host:5432/database");
  }
  const found = new URLSearchParams(parameters);
  const pick = <Value extends string>(name: string, values: readonly Value[]) => {
    const value = found.get(name);
    if (value === null) return;
    const known = values.find((other) => other === value);
    if (!known) throw new DatabaseError(`The ${name} cannot be '${value}'`);
    return known;
  };
  const userName = decode(user) || userInfo().username;
  const sslMode = pick("sslmode", SSL_MODES);
  const channelBinding = pick("channel_binding", CHANNEL_BINDINGS);
  const settings = found.get("options");
  return {
    host: decode(host).replace(/^\[(.*)\]$/, "$1") || found.get("host") || "localhost",
    port: Number(port ?? found.get("port") ?? 5432),
    user: userName,
    ...(password && { password: decode(password) }),
    database: decode(database) || userName,
    ...(sslMode && { sslMode }),
    ...(channelBinding && { channelBinding }),
    ...(settings && { settings }),
  };
}

function decode(text = "") {
  try {
    return decodeURIComponent(text);
  } catch {
    // It was not written for a URL.
    return text;
  }
}

async function request<Answer>(
  content: PostgresRequest,
  { run, isSandboxed }: DatabasePlace,
  signal?: AbortSignal,
) {
  signal?.throwIfAborted();
  // The process stops the query when this ends. If it was killed, that would go on in the database.
  const stdin = new ReadableStream<Uint8Array>({
    start: (controller) => {
      controller.enqueue(Buffer.from(`${JSON.stringify(content)}\n`));
      const close = () => {
        try {
          controller.close();
        } catch {
          // The process has ended by itself.
        }
      };
      signal?.addEventListener("abort", close, { once: true });
    },
  });
  // Not in the worktree, as Bun would load the .env file from there.
  const child = await run([...getServerCommand(isSandboxed), POSTGRES_COMMAND], { cwd: "/", stdin });
  return readAnswer<Answer>(child, signal);
}
