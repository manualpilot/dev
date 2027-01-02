import { parseRedisUrl } from "./databases/redis.ts";
import { connect } from "./databases/redis-process.ts";

/**
 * The URLs of a Redis and a Valkey server for the tests, with a user who can do everything. It does not matter how they
 * run, or what else is on them, as long as one of their databases is empty. Without one, the tests that need it are
 * skipped.
 */
const { TEST_REDIS_URL = "", TEST_VALKEY_URL = "" } = process.env;

/** The servers by their names, with the URL of each, which is empty if there is none. */
export const REDIS_SERVERS = [
  ["Redis", TEST_REDIS_URL],
  ["Valkey", TEST_VALKEY_URL],
] as const;

export const hasRedis = TEST_REDIS_URL !== "";

/** Whether a sandbox can connect to it, as that does not have the sockets of this computer. */
export const hasRedisPort = hasRedis && !parseRedisUrl(TEST_REDIS_URL).host.startsWith("/");

/** In seconds. After this, another test can have a database that nobody has dropped. */
const CLAIM_TIME = 600;

/** Finds an empty database that no other test uses. The tests leave alone all else that is on the server. */
export async function createRedis(server = TEST_REDIS_URL) {
  const url = new URL(server);
  const main = connect({ ...parseRedisUrl(server), database: 0 });
  const claim = (database: number) => `mp_dev_test:${database}`;
  for (let database = 1; ; database++) {
    url.pathname = `/${database}`;
    const options = parseRedisUrl(url.href);
    /** Another connection than those of the app, as a program would have. */
    const client = connect(options);
    await client.send("SELECT", [database]);
    const isClaimed = (await main.send("SET", [claim(database), "1", "NX", "EX", CLAIM_TIME])) === "OK";
    if (!isClaimed || (await client.send("DBSIZE", [])) > 0) {
      if (isClaimed) await main.send("DEL", [claim(database)]);
      client.close();
      continue;
    }
    return {
      url: url.href,
      options,
      client,
      /** Counts the connections to the database that wait for the answer to a command like this. */
      countRunning: async (text: string) => {
        const clients: string = await main.send("CLIENT", ["LIST"]);
        const command = text.split(" ")[0]?.toLowerCase();
        return clients
          .split("\n")
          .filter((line) => line.includes(` db=${database} `) && line.includes(` cmd=${command} `)).length;
      },
      drop: async () => {
        await client.send("FLUSHDB", []);
        await main.send("DEL", [claim(database)]);
        client.close();
        main.close();
      },
    };
  }
}
