import { createApp } from "./app.ts";
import { openDatabase } from "./database.ts";

// After an edit, `bun --hot` runs this file again in the same process. The open WebSockets would stay with the
// app from before the edit, so that one stops.
const hot = globalThis as { app?: ReturnType<typeof createApp> };
await hot.app?.stop(true);

const app = createApp(openDatabase(process.env.DATABASE_PATH ?? "data/develop.sqlite"));
hot.app = app;

app.listen(Number(process.env.PORT ?? 3000));
console.log(`Listening on ${app.server?.url}`);
