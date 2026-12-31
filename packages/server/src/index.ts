import { SQLITE_COMMAND } from "./databases/sqlite-command.ts";
import { MOUNT_COMMAND } from "./sandbox/mount-command.ts";
import { NETWORK_COMMAND } from "./sandbox/network-command.ts";

// The server starts itself with these, for every query and for the sandboxes. They should not have to wait until all of
// the server has loaded.
if (process.argv[2] === SQLITE_COMMAND) {
  const { runSqliteProcess } = await import("./databases/sqlite-process.ts");
  await runSqliteProcess();
} else if (process.argv[2] === NETWORK_COMMAND) {
  const { runNetworkProcess } = await import("./sandbox/network-process.ts");
  await runNetworkProcess(process.argv.slice(3));
} else if (process.argv[2] === MOUNT_COMMAND) {
  const { runMountProcess } = await import("./sandbox/mount-process.ts");
  await runMountProcess(process.argv.slice(3));
} else {
  await import("./main.ts");
}
