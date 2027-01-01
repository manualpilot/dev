import { rmSync } from "node:fs";
import { createApp } from "./app.ts";
import { getDatabasePath, openDatabase } from "./database.ts";
import { getExpectedOrigin } from "./documents.ts";
import { openForwards } from "./forwards.ts";
import { cleanBundle, getBundleDirectory } from "./language-servers/bundle.ts";
import { getConfigDirectory } from "./preferences.ts";
import { listPublicAddresses } from "./proxy.ts";
import { openSandboxes } from "./sandbox/sandboxes.ts";
import { reportReady, runService } from "./service.ts";
import { runSetPassword } from "./set-password.ts";
import { getImageDirectory } from "./terminals.ts";
import { listen } from "./tls.ts";

const [command, action] = process.argv.slice(2);
if (command === undefined) await serve();
else if (command === "service") process.exit(runService(action));
else {
  const error =
    command === "set-password" ? await runSetPassword(getDatabasePath()) : `There is no command "${command}"`;
  if (error) console.error(error);
  process.exit(error ? 1 : 0);
}

async function serve() {
  // After an edit, `bun --hot` runs this file again in the same process. The open WebSockets would stay with the
  // app from before the edit, so that one stops.
  const hot = globalThis as { stop?: ReturnType<typeof listen> };
  await hot.stop?.();

  // This throws if it is wrong. Otherwise, only the requests would fail.
  getExpectedOrigin();
  const db = openDatabase(getDatabasePath());
  const sandboxes = openSandboxes(db);
  const forwards = openForwards(db, sandboxes);
  const app = createApp(db, { sandboxes, forwards });
  hot.stop = listen(app, Number(process.env.PORT ?? 3000), getConfigDirectory(), {
    onListen: forwards.start,
  });
  // These are from terminals that ended with the last server. If that still runs, this one could not listen.
  rmSync(getImageDirectory(), { recursive: true, force: true });
  cleanBundle(getBundleDirectory(getConfigDirectory())).catch((error) => console.error(error));
  const url = new URL(app.server?.url ?? "");
  // Browsers only keep the login over plain HTTP if the address is this one.
  url.hostname = "localhost";
  console.log(`Listening on ${url}`);
  // With a certificate, it listens on all interfaces.
  if (url.protocol === "https:") {
    for (const { name, address } of listPublicAddresses()) {
      url.hostname = address.includes(":") ? `[${address}]` : address;
      console.log(`  ${url} (${name})`);
    }
  }
  reportReady();
}
