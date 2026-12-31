import {
  createServer,
  type IncomingHttpHeaders,
  type IncomingMessage,
  request,
  type Server,
  type ServerResponse,
  STATUS_CODES,
} from "node:http";
import { createServer as createTlsServer, type Server as TlsServer } from "node:https";
import { connect } from "node:net";
import { networkInterfaces } from "node:os";
import type { Duplex } from "node:stream";
import { type Auth, LOGIN_COOKIES } from "./auth.ts";

export interface Certificate {
  cert: string;
  key: string;
}

export type PortProxy = Awaited<ReturnType<typeof startProxy>>;

/** In milliseconds. */
const CONNECT_TIMEOUT = 1000;
const ADDRESS_INTERVAL = 2000;

/** These are about one connection, and not about what goes through it. Node takes care of "transfer-encoding". */
const CONNECTION_HEADERS = ["connection", "keep-alive", "proxy-connection", "te", "trailer", "upgrade"];

/** Where to connect to for a local port. Without a host, it is a socket in the file system. */
export type LocalPlace = { host: string; port: number } | { socketPath: string };

/** A server can listen on only one of these. */
const LOCAL_ADDRESSES = ["127.0.0.1", "::1"] as const;

/**
 * The address to listen on: all of them with a certificate, and only a local one without, as what goes over plain HTTP
 * should not leave this computer.
 */
export function getListenAddress(certificate: Certificate | undefined) {
  return certificate ? undefined : LOCAL_ADDRESSES[0];
}

/** Finds the address of this computer on which something listens on a port, if there is one. */
export async function findLocalAddress(port: number) {
  for (const address of LOCAL_ADDRESSES) if (await canConnect(address, port)) return address;
}

/** Finds what listens on a port of this computer. */
export async function findLocalPlace(port: number): Promise<LocalPlace | undefined> {
  const host = await findLocalAddress(port);
  return host && { host, port };
}

/**
 * Listens on a public port, and passes the HTTP requests and WebSockets that come in on to a local one, if they have
 * the login of this server. With a certificate, the public side is over TLS. Without one, only this computer can reach
 * it. Throws if it cannot listen.
 *
 * If what is local is on the same port of this computer, this leaves the local addresses to that, and only takes the
 * others. Without a certificate, that is none.
 */
export async function startProxy(
  publicPort: number,
  { isSamePort, find }: { isSamePort: boolean; find: () => Promise<LocalPlace | undefined> },
  authenticate: Auth["authenticate"],
  certificate?: Certificate,
  addressInterval = ADDRESS_INTERVAL,
) {
  /** By the address that they listen on. The one that listens on all of them has undefined. */
  const servers = new Map<string | undefined, Server>();
  /** The connections of WebSockets, which the servers do not keep track of. */
  const sockets = new Set<Duplex>();
  let place: LocalPlace | undefined;

  /** Starts a request to the local port, for one that came in. Returns undefined if nothing listens there. */
  const pass = async (incoming: IncomingMessage, headers: IncomingHttpHeaders) => {
    place ??= await find();
    if (!place) return;
    const outgoing = request({
      ...place,
      method: incoming.method,
      path: incoming.url,
      headers,
    });
    outgoing.on("error", () => {
      // What listens there next can have another address.
      place = undefined;
    });
    return outgoing;
  };

  /** Finds the login that a request comes with, if it has one. */
  const findLogin = ({ headers: { cookie, upgrade } }: IncomingMessage) =>
    authenticate({ headers: new Headers({ ...(cookie && { cookie }), ...(upgrade && { upgrade }) }) });

  const handleRequest = async (incoming: IncomingMessage, response: ServerResponse) => {
    // Without these, a connection that breaks would stop the whole server.
    incoming.on("error", () => {});
    response.on("error", () => {});
    const login = findLogin(incoming);
    if (!login) {
      // The rest of the request is not read.
      response.writeHead(401, {
        "Content-Type": "text/plain",
        "Cache-Control": "no-store",
        Connection: "close",
      });
      return void response.end(STATUS_CODES[401]);
    }
    const fail = () => {
      if (response.headersSent) return void response.destroy();
      response.writeHead(502, { "Content-Type": "text/plain" }).end(STATUS_CODES[502]);
    };
    const outgoing = await pass(incoming, toLocalHeaders(incoming, certificate !== undefined));
    if (!outgoing) return fail();
    outgoing.on("error", fail);
    outgoing.on("response", (answer) => {
      answer.on("error", fail);
      const headers = toPublicHeaders(answer);
      if (login.cookie) headers.push(["Set-Cookie", login.cookie]);
      response.writeHead(answer.statusCode ?? 502, answer.statusMessage, headers.flat());
      // The first part of the body can take a while.
      response.flushHeaders();
      answer.pipe(response);
    });
    response.on("close", () => outgoing.destroy());
    if (response.destroyed) outgoing.destroy();
    else incoming.pipe(outgoing);
  };

  const handleUpgrade = async (incoming: IncomingMessage, socket: Duplex, head: Buffer) => {
    const track = (stream: Duplex) => {
      sockets.add(stream);
      stream.on("error", () => stream.destroy());
      stream.on("close", () => sockets.delete(stream));
    };
    track(socket);
    /** For when there is no WebSocket after all. The body does not matter, as browsers do not show it. */
    const refuse = (status: number) =>
      socket.end(
        toHead(status, [
          ["Connection", "close"],
          ["Content-Length", "0"],
        ]),
      );
    if (!findLogin(incoming)) return void refuse(401);
    const { upgrade } = incoming.headers;
    const headers = {
      ...toLocalHeaders(incoming, certificate !== undefined),
      connection: "Upgrade",
      upgrade,
    };
    const outgoing = await pass(incoming, headers);
    if (!outgoing) return void refuse(502);
    outgoing.on("error", () => refuse(502));
    outgoing.on("response", (answer) => {
      answer.on("error", () => {});
      answer.resume();
      refuse(answer.statusCode ?? 502);
    });
    outgoing.on("upgrade", (answer, local: Duplex, localHead: Buffer) => {
      track(local);
      socket.on("close", () => local.destroy());
      local.on("close", () => socket.destroy());
      if (socket.destroyed) return void local.destroy();
      const answerHeaders = toPublicHeaders(answer);
      answerHeaders.push(["Connection", "Upgrade"], ["Upgrade", answer.headers.upgrade ?? ""]);
      socket.write(toHead(101, answerHeaders));
      if (localHead?.length) socket.write(localHead);
      if (head?.length) local.write(head);
      local.pipe(socket);
      socket.pipe(local);
    });
    socket.on("close", () => outgoing.destroy());
    outgoing.end();
  };

  const listen = async (host?: string) => {
    const server = certificate ? createTlsServer(certificate) : createServer();
    // In milliseconds. Otherwise an upload that takes longer than five minutes is cut off.
    server.requestTimeout = 0;
    server.on("request", handleRequest);
    server.on("upgrade", handleUpgrade);
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen({ port: publicPort, host }, () => {
        server.off("error", reject);
        server.on("error", (error) => console.error(error));
        resolve();
      });
    });
    servers.set(host, server);
  };
  const close = (host?: string) =>
    new Promise<void>((resolve) => {
      const server = servers.get(host);
      if (!server) return resolve();
      servers.delete(host);
      server.close(() => resolve());
      server.closeAllConnections();
    });

  /** Listens on the public addresses that this computer has now, and no longer on those that are gone. */
  const updateAddresses = async () => {
    const hosts = listPublicAddresses().map(({ address }) => address);
    // The port is free at once. The connections that are still there may not notice for a while.
    for (const host of servers.keys()) if (host && !hosts.includes(host)) close(host);
    const results = await Promise.allSettled(hosts.filter((host) => !servers.has(host)).map(listen));
    for (const result of results) {
      // An address can be gone again, and a new one can take a moment before it can be used.
      if (result.status === "rejected" && result.reason.code !== "EADDRNOTAVAIL") throw result.reason;
    }
  };
  let isStopped = false;
  let timer: Timer | undefined;
  let update = Promise.resolve();
  const followAddresses = () => {
    timer = setTimeout(async () => {
      // What goes wrong with a new address does not matter to the others. The next time tries again.
      update = updateAddresses().catch(() => {});
      await update;
      if (!isStopped) followAddresses();
    }, addressInterval);
    timer.unref();
  };

  const stop = async () => {
    isStopped = true;
    clearTimeout(timer);
    await update;
    const closed = Promise.all([...servers.keys()].map(close));
    for (const socket of sockets) socket.destroy();
    await closed;
  };

  if (!isSamePort) await listen(getListenAddress(certificate));
  else if (certificate) {
    try {
      await updateAddresses();
    } catch (error) {
      await stop();
      throw error;
    }
    followAddresses();
  }

  return {
    /** New connections get the new certificate, and the open ones stay. */
    renew: (next: Certificate) => {
      if (!certificate) return;
      certificate = next;
      for (const server of servers.values()) (server as TlsServer).setSecureContext(next);
    },
    /** Frees the port, and closes all connections. */
    stop,
  };
}

/**
 * The addresses at which others can reach this computer, with the names of their interfaces. Browsers cannot visit those
 * that are link-local.
 */
export function listPublicAddresses() {
  return Object.entries(networkInterfaces())
    .flatMap(([name, addresses]) => (addresses ?? []).map((address) => ({ ...address, name })))
    .filter(({ internal, address }) => !internal && !/^fe[89ab]/i.test(address))
    .map(({ name, address }) => ({ name, address }));
}

function canConnect(host: string, port: number) {
  return new Promise<boolean>((resolve) => {
    const socket = connect({ host, port });
    const finish = (connected: boolean) => {
      clearTimeout(timeout);
      socket.destroy();
      resolve(connected);
    };
    const timeout = setTimeout(finish, CONNECT_TIMEOUT, false);
    socket.on("connect", () => finish(true));
    socket.on("error", () => finish(false));
  });
}

/** The names of the headers that go no further than the connection that they came with. */
function listConnectionHeaders({ connection }: IncomingHttpHeaders) {
  const others = connection?.split(",").map((name) => name.trim().toLowerCase()) ?? [];
  return new Set([...CONNECTION_HEADERS, ...others]);
}

function toLocalHeaders({ headers, socket }: IncomingMessage, isSecure: boolean): IncomingHttpHeaders {
  const dropped = listConnectionHeaders(headers);
  const kept = Object.fromEntries(Object.entries(headers).filter(([name]) => !dropped.has(name)));
  // Browsers send the login to every port of the host, and it is not for what listens there.
  const cookie = headers.cookie
    ?.split(";")
    .filter((pair) => !isLoginCookie(pair))
    .join(";")
    .trim();
  if (cookie) kept.cookie = cookie;
  else delete kept.cookie;

  // Without a proxy in front of this one, anyone could have put anything there.
  const isTrusted = process.env.TRUST_PROXY === "true";
  const before = isTrusted ? headers["x-forwarded-for"] : undefined;
  delete kept.forwarded;
  return {
    ...kept,
    "x-forwarded-for": [before, socket.remoteAddress].filter(Boolean).join(", "),
    "x-forwarded-host": (isTrusted && headers["x-forwarded-host"]) || headers.host,
    "x-forwarded-proto": (isTrusted && headers["x-forwarded-proto"]) || (isSecure ? "https" : "http"),
  };
}

/** The headers of an answer. There can be more than one with the same name. */
function toPublicHeaders({ headers, rawHeaders }: IncomingMessage) {
  const dropped = listConnectionHeaders(headers);
  const kept: [string, string][] = [];
  for (let i = 0; i < rawHeaders.length; i += 2) {
    const [name = "", value = ""] = rawHeaders.slice(i, i + 2);
    const key = name.toLowerCase();
    // One with the name of the login would take its place in the browser.
    if (!dropped.has(key) && !(key === "set-cookie" && isLoginCookie(value))) kept.push([name, value]);
  }
  return kept;
}

/** Whether a cookie, as in "name=value", is one of a login. */
function isLoginCookie(pair: string) {
  return LOGIN_COOKIES.has(pair.split("=", 1)[0]?.trim() ?? "");
}

function toHead(status: number, headers: readonly [string, string][]) {
  const lines = headers.map(([name, value]) => `${name}: ${value}\r\n`);
  return `HTTP/1.1 ${status} ${STATUS_CODES[status] ?? ""}\r\n${lines.join("")}\r\n`;
}
