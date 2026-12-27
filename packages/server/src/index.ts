import { createApp } from "./app.ts";
import { openDatabase } from "./database.ts";
import { runSetPassword } from "./set-password.ts";

const DATABASE_PATH = process.env.DATABASE_PATH ?? "data/develop.sqlite";

const command = process.argv[2];
if (command === undefined) await serve();
else {
  const error =
    command === "set-password" ? await runSetPassword(DATABASE_PATH) : `There is no command "${command}"`;
  if (error) console.error(error);
  process.exit(error ? 1 : 0);
}

async function serve() {
  // After an edit, `bun --hot` runs this file again in the same process. The open WebSockets would stay with the
  // app from before the edit, so that one stops.
  const hot = globalThis as { app?: ReturnType<typeof createApp> };
  await hot.app?.stop(true);

  const app = createApp(openDatabase(DATABASE_PATH));
  hot.app = app;

  app.listen(Number(process.env.PORT ?? 3000));
  console.log(`Listening on ${app.server?.url}`);
}
