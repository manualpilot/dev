import { parseMysqlUrl } from "./databases/mysql.ts";
import { connect } from "./databases/mysql-process.ts";

/**
 * The URLs of a MySQL and a MariaDB server for the tests, with a user who can do everything. It does not matter how they
 * run, or what else is on them. Without one, the tests that need it are skipped.
 */
const { TEST_MYSQL_URL = "", TEST_MARIADB_URL = "" } = process.env;

/** The servers by their names, with the URL of each, which is empty if there is none. */
export const MYSQL_SERVERS = [
  ["MySQL", TEST_MYSQL_URL],
  ["MariaDB", TEST_MARIADB_URL],
] as const;

export const hasMysql = TEST_MYSQL_URL !== "";

/** Whether a sandbox can connect to it, as that does not have the sockets of this computer. */
export const hasMysqlPort = hasMysql && !parseMysqlUrl(TEST_MYSQL_URL).host.startsWith("/");

/** Creates an empty database with a name of its own. The tests leave alone all else that is on the server. */
export async function createMysql(server = TEST_MYSQL_URL) {
  const name = `mp_dev_test_${crypto.randomUUID().slice(0, 8)}`;
  const url = new URL(server);
  url.pathname = `/${name}`;
  await runOnServer(server, `CREATE DATABASE ${name}`);
  const options = parseMysqlUrl(url.href);
  /** Another connection than those of the app, as a program would have. */
  const sql = connect(options);
  return {
    name,
    url: url.href,
    options,
    sql,
    /** Counts the connections to the database that run a statement with this in it. */
    countRunning: async (text: string) => {
      const [row] = await sql`SELECT COUNT(*) AS count FROM information_schema.processlist
        WHERE db = ${name} AND info LIKE ${`%${text}%`} AND id <> CONNECTION_ID()`;
      return Number(row.count);
    },
    drop: async () => {
      await sql.close({ timeout: 0 });
      await runOnServer(server, `DROP DATABASE ${name}`);
    },
  };
}

async function runOnServer(server: string, statement: string) {
  const sql = connect(parseMysqlUrl(server));
  try {
    await sql.unsafe(statement).simple();
  } finally {
    await sql.close({ timeout: 0 });
  }
}
