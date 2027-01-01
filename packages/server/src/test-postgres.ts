import { parseConnectionUrl } from "./databases/postgres.ts";
import { connect } from "./databases/postgres-process.ts";

/**
 * The URL of a Postgres server for the tests, with a user who can create databases. It does not matter how it runs, or
 * what else is on it. Without one, the tests that need it are skipped.
 */
const { TEST_POSTGRES_URL = "" } = process.env;

export const hasPostgres = TEST_POSTGRES_URL !== "";

/** Whether a sandbox can connect to it, as that does not have the sockets of this computer. */
export const hasPostgresPort = hasPostgres && !parseConnectionUrl(TEST_POSTGRES_URL).host.startsWith("/");

/** Creates an empty database with a name of its own. The tests leave alone all else that is on the server. */
export async function createPostgres() {
  const name = `mp_dev_test_${crypto.randomUUID().slice(0, 8)}`;
  const url = new URL(TEST_POSTGRES_URL);
  url.pathname = `/${name}`;
  await runOnServer(`CREATE DATABASE ${name}`);
  const options = parseConnectionUrl(url.href);
  /** Another connection than those of the app, as a program would have. */
  const sql = connect(options);
  return {
    name,
    url: url.href,
    options,
    sql,
    /** Counts the connections to the database that run a statement with this in it. */
    countRunning: async (text: string) => {
      const [row] = await sql`SELECT count(*)::int AS count FROM pg_stat_activity
        WHERE datname = current_database() AND query LIKE ${`%${text}%`} AND pid <> pg_backend_pid()`;
      return Number(row.count);
    },
    drop: async () => {
      await sql.close({ timeout: 0 });
      await runOnServer(`DROP DATABASE ${name} WITH (FORCE)`);
    },
  };
}

async function runOnServer(statement: string) {
  const sql = connect(parseConnectionUrl(TEST_POSTGRES_URL));
  try {
    await sql.unsafe(statement).simple();
  } finally {
    await sql.close({ timeout: 0 });
  }
}
