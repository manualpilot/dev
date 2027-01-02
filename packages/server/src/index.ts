import { ARCHIVE_COMMAND } from "./archive/archive-command.ts";
import { MYSQL_COMMAND } from "./databases/mysql-command.ts";
import { POSTGRES_COMMAND } from "./databases/postgres-command.ts";
import { REDIS_COMMAND } from "./databases/redis-command.ts";
import { SQLITE_COMMAND } from "./databases/sqlite-command.ts";
import { MOUNT_COMMAND } from "./sandbox/mount-command.ts";
import { NETWORK_COMMAND } from "./sandbox/network-command.ts";
import { SEARCH_COMMAND } from "./search/search-command.ts";

// The server starts itself with these, for every query, search and archive, and for the sandboxes. They should not have to wait
// until all of the server has loaded.
if (process.argv[2] === SQLITE_COMMAND) {
  const { runSqliteProcess } = await import("./databases/sqlite-process.ts");
  await runSqliteProcess();
} else if (process.argv[2] === POSTGRES_COMMAND) {
  const { runPostgresProcess } = await import("./databases/postgres-process.ts");
  await runPostgresProcess();
} else if (process.argv[2] === MYSQL_COMMAND) {
  const { runMysqlProcess } = await import("./databases/mysql-process.ts");
  await runMysqlProcess();
} else if (process.argv[2] === REDIS_COMMAND) {
  const { runRedisProcess } = await import("./databases/redis-process.ts");
  await runRedisProcess();
} else if (process.argv[2] === SEARCH_COMMAND) {
  const { runSearchProcess } = await import("./search/search-process.ts");
  await runSearchProcess();
} else if (process.argv[2] === ARCHIVE_COMMAND) {
  const { runArchiveProcess } = await import("./archive/archive-process.ts");
  await runArchiveProcess(process.argv.slice(3));
} else if (process.argv[2] === NETWORK_COMMAND) {
  const { runNetworkProcess } = await import("./sandbox/network-process.ts");
  await runNetworkProcess(process.argv.slice(3));
} else if (process.argv[2] === MOUNT_COMMAND) {
  const { runMountProcess } = await import("./sandbox/mount-process.ts");
  await runMountProcess(process.argv.slice(3));
} else {
  await import("./main.ts");
}
