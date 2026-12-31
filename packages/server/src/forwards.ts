import type { Database } from "bun:sqlite";
import { Elysia, t } from "elysia";
import { openAuth } from "./auth.ts";
import { parseSessionName } from "./documents.ts";
import { type Certificate, findLocalPlace, type LocalPlace, type PortProxy, startProxy } from "./proxy.ts";
import { createQueue } from "./queue.ts";
import type { openSandboxes } from "./sandbox/sandboxes.ts";

/** A port of this computer, or of the sandbox of a session, that the session makes public. */
export interface Forward {
  id: number;
  /** The one that something in the session listens on. */
  localPort: number;
  /** The one that the server listens on for it. */
  publicPort: number;
  /** Whether the public port is open. */
  enabled: boolean;
  /** Whether something listens on the local port. */
  isLocalUp: boolean;
  /** Whether the public port itself is that of what listens there, for whoever is on this computer. */
  isDirect: boolean;
  /** Why the public port is not open although it is enabled. */
  error?: string;
}

/** Why a port cannot be forwarded. */
export interface ForwardRejection {
  field: "localPort" | "publicPort";
  error: string;
}

interface ForwardRow {
  id: number;
  sessionId: number;
  localPort: number;
  publicPort: number;
  enabled: number;
}

type Ports = Pick<Forward, "localPort" | "publicPort">;

interface Watcher {
  sessionId: number;
  onChange: (forwards: readonly Forward[]) => void;
  /** The JSON of what it got last. */
  last?: string;
}

/** In milliseconds. */
const CHECK_INTERVAL = 2000;
const MAX_PORT = 0xffff;
/** The ports to pick from if the one of the sandbox is taken. The system does not give these to anyone by itself. */
const FREE_PORTS = { first: 20_000, last: 32_000 };
const MAX_TRIES = 20;
const COLUMNS = `id, session_id AS sessionId, local_port AS localPort, public_port AS publicPort, enabled`;

/**
 * Keeps the ports that the sessions forward, and listens on the public ones that are enabled. A port that a session has
 * in one of its forwards cannot be in any other, whether or not that is enabled, but both ports of one can be the same.
 * The local ports of a sandbox are its own, so those can also be the ones of any other session. Only those who are logged
 * in to this server get through.
 */
export function openForwards(
  db: Database,
  sandboxes: ReturnType<typeof openSandboxes>,
  checkInterval = CHECK_INTERVAL,
) {
  const listAll = db.query<ForwardRow, []>(`SELECT ${COLUMNS} FROM forwards ORDER BY id`);
  const list = db.query<ForwardRow, [{ sessionId: number }]>(
    `SELECT ${COLUMNS} FROM forwards WHERE session_id = $sessionId ORDER BY id`,
  );
  const find = db.query<ForwardRow, [{ id: number }]>(`SELECT ${COLUMNS} FROM forwards WHERE id = $id`);
  const findByPort = db.query<{ sessionId: number; name: string; workspace: string }, [{ port: number }]>(
    `SELECT sessions.id AS sessionId, sessions.name, workspaces.name AS workspace
     FROM forwards JOIN sessions ON sessions.id = session_id JOIN workspaces ON workspaces.id = workspace_id
     WHERE $port = public_port OR ($port = local_port AND sandbox = 0)`,
  );
  // This does nothing for a session that was deleted.
  const insert = db.query<{ id: number }, [Ports & { sessionId: number }]>(
    `INSERT INTO forwards (session_id, local_port, public_port, enabled)
     SELECT id, $localPort, $publicPort, 1 FROM sessions WHERE id = $sessionId RETURNING id`,
  );
  const setEnabled = db.query<null, [{ id: number; enabled: number }]>(
    "UPDATE forwards SET enabled = $enabled WHERE id = $id",
  );
  const remove = db.query<null, [{ id: number }]>("DELETE FROM forwards WHERE id = $id");

  const { authenticate } = openAuth(db);

  /** By the ids of the forwards, as is what went wrong with the others. */
  const proxies = new Map<number, PortProxy>();
  const errors = new Map<number, string>();
  /** The local ports of this computer on which something listens. */
  const upPorts = new Set<number>();
  const watchers = new Set<Watcher>();
  let ownPort: number | undefined;
  let certificate: Certificate | undefined;
  let isStopped = false;

  // One at a time, as opening a port takes a moment, in which another change could be about the same one.
  const inTurn = createQueue();

  const toForward = ({ sessionId, ...row }: ForwardRow): Forward => {
    const error = errors.get(row.id);
    const isSandboxed = sandboxes.has(sessionId);
    const forward = {
      ...row,
      enabled: row.enabled === 1,
      isLocalUp: isSandboxed ? sandboxes.isListening(sessionId, row.localPort) : upPorts.has(row.localPort),
      isDirect: !isSandboxed && row.localPort === row.publicPort,
    };
    return error === undefined ? forward : { ...forward, error };
  };

  const check = async (sessionId: number, port: number) => {
    if (sandboxes.has(sessionId)) return;
    if (await findLocalPlace(port)) upPorts.add(port);
    else upPorts.delete(port);
  };
  const findPlace = async (sessionId: number, port: number): Promise<LocalPlace | undefined> => {
    if (!sandboxes.has(sessionId)) return findLocalPlace(port);
    const socketPath = sandboxes.forward(sessionId, port);
    return socketPath === undefined ? undefined : { socketPath };
  };
  /** Tells a watcher how things are now, if it does not know that yet. */
  const tell = (watcher: Watcher) => {
    if (!watchers.has(watcher)) return;
    const forwards = list.all({ sessionId: watcher.sessionId }).map(toForward);
    const json = JSON.stringify(forwards);
    if (json === watcher.last) return;
    watcher.last = json;
    watcher.onChange(forwards);
  };
  const tellSession = (sessionId: number) => {
    for (const watcher of watchers) if (watcher.sessionId === sessionId) tell(watcher);
  };

  /** Opens the public port. Returns what went wrong, if anything. */
  const open = async (id: number, { sessionId, localPort, publicPort }: Ports & { sessionId: number }) => {
    const local = {
      isSamePort: publicPort === localPort && !sandboxes.has(sessionId),
      find: () => findPlace(sessionId, localPort),
    };
    try {
      // The sandbox has to know before the first request comes.
      if (sandboxes.has(sessionId)) sandboxes.forward(sessionId, localPort);
      const proxy = await startProxy(publicPort, local, authenticate, certificate, checkInterval);
      if (isStopped) await proxy.stop();
      else proxies.set(id, proxy);
      errors.delete(id);
    } catch (error) {
      return describeError(error, publicPort);
    }
  };
  const close = async (id: number) => {
    const proxy = proxies.get(id);
    proxies.delete(id);
    errors.delete(id);
    await proxy?.stop();
  };

  const findRejection = (sessionId: number, ports: Ports): ForwardRejection | undefined => {
    for (const field of ["localPort", "publicPort"] as const) {
      const port = ports[field];
      if (!Number.isInteger(port) || port < 1 || port > MAX_PORT)
        return { field, error: `Enter a port from 1 to ${MAX_PORT}` };
      if (field === "localPort" && sandboxes.has(sessionId)) {
        if (!list.all({ sessionId }).some((row) => row.localPort === port)) continue;
        return { field, error: "This session already uses this port" };
      }
      if (port === ownPort) return { field, error: "This server uses this port" };
      const user = findByPort.get({ port });
      if (user) {
        const isSame = user.sessionId === sessionId;
        const name = isSame ? "This session" : `The session ${user.name} of ${user.workspace}`;
        return { field, error: `${name} already uses this port` };
      }
    }
  };

  const add = async (sessionId: number, ports: Ports) => {
    const rejection = findRejection(sessionId, ports);
    if (rejection) return rejection;
    const id = insert.get({ sessionId, ...ports })?.id;
    if (id === undefined) return;
    const error = await open(id, { sessionId, ...ports });
    if (error !== undefined) {
      remove.run({ id });
      return { field: "publicPort", error } satisfies ForwardRejection;
    }
    await check(sessionId, ports.localPort);
    tellSession(sessionId);
    const row = find.get({ id });
    return row ? toForward(row) : undefined;
  };

  return {
    /** For when the server itself listens, and again each time that it has a new certificate. */
    start: (port: number, next?: Certificate) =>
      inTurn(async () => {
        ownPort = port;
        const isNew = next?.cert !== certificate?.cert || next?.key !== certificate?.key;
        certificate = next;
        if (next && isNew) for (const proxy of proxies.values()) proxy.renew(next);
        for (const row of listAll.all()) {
          if (!row.enabled || proxies.has(row.id) || isStopped) continue;
          const error = await open(row.id, row);
          if (error !== undefined) errors.set(row.id, error);
          tellSession(row.sessionId);
        }
      }),
    /** Closes all ports for good. */
    stop: () => {
      isStopped = true;
      return Promise.all([...proxies.keys()].map(close));
    },
    /** Closes the ports of sessions that are gone. */
    prune: () =>
      inTurn(async () => {
        for (const id of [...proxies.keys(), ...errors.keys()]) if (!find.get({ id })) await close(id);
      }),
    /** Opens the public port too. Returns undefined if there is no such session. */
    add: (sessionId: number, ports: Ports) => inTurn(() => add(sessionId, ports)),
    /**
     * Forwards the ports that a project declares, other than those that its session has already. The public ones are the
     * same if they are free.
     */
    addDeclared: (sessionId: number, localPorts: readonly number[]) =>
      inTurn(async () => {
        for (const localPort of localPorts) {
          if (list.all({ sessionId }).some((row) => row.localPort === localPort)) continue;
          for (let count = 0; count < MAX_TRIES; count++) {
            const { first, last } = FREE_PORTS;
            const other = first + Math.floor(Math.random() * (last - first));
            const added = await add(sessionId, { localPort, publicPort: count === 0 ? localPort : other });
            if (!added || "id" in added) break;
          }
        }
      }),
    /** Opens or closes the public port. If it cannot be opened, this returns why, and nothing changes. */
    setEnabled: (id: number, enabled: boolean) =>
      inTurn(async () => {
        const row = find.get({ id });
        if (!row) return;
        if (!enabled) await close(id);
        else if (!proxies.has(id)) {
          const error = await open(id, row);
          if (error !== undefined) return { error };
        }
        setEnabled.run({ id, enabled: enabled ? 1 : 0 });
        tellSession(row.sessionId);
        return toForward({ ...row, enabled: enabled ? 1 : 0 });
      }),
    /** It does not matter if it is gone already. */
    remove: (id: number) =>
      inTurn(async () => {
        const row = find.get({ id });
        remove.run({ id });
        await close(id);
        if (row) tellSession(row.sessionId);
      }),
    /** Calls back with the forwards of a session, once it is known what listens, and again on every change. */
    watch: (sessionId: number, onChange: Watcher["onChange"]) => {
      const watcher: Watcher = { sessionId, onChange };
      watchers.add(watcher);
      let timer: Timer | undefined;
      const update = async () => {
        await Promise.all(list.all({ sessionId }).map(({ localPort }) => check(sessionId, localPort)));
        if (!watchers.has(watcher)) return;
        tell(watcher);
        timer = setTimeout(update, checkInterval);
        timer.unref();
      };
      update();
      return {
        current: () =>
          watcher.last === undefined ? undefined : (JSON.parse(watcher.last) as readonly Forward[]),
        stop: () => {
          watchers.delete(watcher);
          clearTimeout(timer);
        },
      };
    },
  };
}

/** The API for the forwards, under /forwards. Those that have the session open hear of every change. */
export function createForwardsApi(forwards: ReturnType<typeof openForwards>) {
  const params = t.Object({ id: t.Number() });
  return (
    new Elysia({ prefix: "/forwards" })
      // The session is given by the name of its document.
      .post(
        "/",
        async ({ body: { session, ...ports }, status }) => {
          const { id, path } = parseSessionName(session) ?? {};
          const added = id === undefined || path !== undefined ? undefined : await forwards.add(id, ports);
          if (!added) return status(404, { error: "Not found" });
          return "field" in added ? status(409, added) : added;
        },
        { body: t.Object({ session: t.String(), localPort: t.Number(), publicPort: t.Number() }) },
      )
      .patch(
        "/:id",
        async ({ params: { id }, body, status }) => {
          const forward = await forwards.setEnabled(id, body.enabled);
          if (!forward) return status(404, { error: "Not found" });
          return "id" in forward ? forward : status(409, forward);
        },
        { params, body: t.Object({ enabled: t.Boolean() }) },
      )
      .delete(
        "/:id",
        async ({ params: { id } }) => {
          await forwards.remove(id);
          return { id };
        },
        { params },
      )
  );
}

function describeError(error: unknown, port: number) {
  const { code } = error as NodeJS.ErrnoException;
  if (code === "EADDRINUSE") return `Port ${port} is already in use`;
  if (code === "EACCES") return `The server is not allowed to use port ${port}`;
  console.error(error);
  return `The server could not open port ${port}`;
}
