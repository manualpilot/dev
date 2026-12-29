import { SQLITE_COMMAND } from "./databases/sqlite-command.ts";

// The server starts itself with this for every query, which should not have to wait until all of the server has loaded.
if (process.argv[2] === SQLITE_COMMAND) {
  const { runSqliteProcess } = await import("./databases/sqlite-process.ts");
  await runSqliteProcess();
} else {
  await import("./main.ts");
}
