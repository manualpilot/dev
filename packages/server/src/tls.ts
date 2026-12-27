import { readFileSync, unwatchFile, watchFile } from "node:fs";
import { join } from "node:path";
import { createSecureContext } from "node:tls";
import type { AnyElysia } from "elysia";
import { type Certificate, getListenAddress } from "./proxy.ts";

/** In milliseconds. */
const WATCH_INTERVAL = 5000;

interface ListenOptions {
  /** In milliseconds. */
  watchInterval?: number;
  /** Called with the port when the server listens, and again each time that it has a new certificate. */
  onListen?: (port: number, certificate?: Certificate) => void;
}

type App = Pick<AnyElysia, "listen" | "server" | "stop">;

/**
 * Starts the server, over TLS if the directory has a cert.pem and a key.pem. When these are renewed, new connections
 * get the new certificate, and the open ones stay. Without them, only this computer can reach the server. Returns a
 * function that stops all of it.
 */
export function listen(
  app: App,
  port: number,
  directory: string,
  { watchInterval = WATCH_INTERVAL, onListen }: ListenOptions = {},
) {
  const paths = { cert: join(directory, "cert.pem"), key: join(directory, "key.pem") };
  /** Those from before a renewal, for as long as they have connections. */
  const oldServers = new Set<NonNullable<App["server"]>>();
  let current = readCertificate(paths);
  app.listen({ port, hostname: getListenAddress(current), tls: current });
  onListen?.(app.server?.port ?? port, current);

  const renew = () => {
    try {
      const next = readCertificate(paths);
      if (!next || (next.cert === current?.cert && next.key === current.key)) return;
      const old = app.server;
      if (!old) return;
      // A server that is stopped does not have it anymore.
      const { port } = old;
      // Bun cannot replace the certificate of a server. This one only stops listening, which frees the port at once.
      // A client that connects in the moment until the next one listens is refused or reset.
      oldServers.add(old);
      old.stop().finally(() => oldServers.delete(old));
      app.listen({ port, hostname: getListenAddress(next), tls: next });
      current = next;
      onListen?.(app.server?.port ?? 0, next);
      console.log("Loaded the new TLS certificate");
    } catch (error) {
      // One of the files may be written before the other. The next change tries again.
      console.error(`Could not load the new TLS certificate: ${error}`);
    }
  };
  // This looks at the files themselves, as a change to what a symbolic link leads to is not an event in its directory.
  if (current) {
    for (const path of Object.values(paths))
      watchFile(path, { interval: watchInterval, persistent: false }, renew);
  }

  return async () => {
    for (const path of Object.values(paths)) unwatchFile(path, renew);
    for (const server of oldServers) server.stop(true);
    await app.stop(true);
  };
}

/** Returns undefined if one of the files is missing, and throws if they cannot be used. */
function readCertificate(paths: { cert: string; key: string }) {
  const cert = readIfPresent(paths.cert);
  const key = readIfPresent(paths.key);
  if (cert === undefined || key === undefined) return;
  // The check below does not mind these.
  if (cert === "" || key === "") throw new Error("the certificate or its key is empty");
  createSecureContext({ cert, key });
  return { cert, key };
}

function readIfPresent(path: string) {
  try {
    return readFileSync(path, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
}
