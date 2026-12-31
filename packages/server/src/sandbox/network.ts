import { createSocket } from "node:dgram";
import { lookup } from "node:dns/promises";
import { BlockList, connect, createServer, isIP, isIPv6, type Socket } from "node:net";
import { networkInterfaces } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { Readable } from "node:stream";
import { getSandboxEnvironment } from "../environment.ts";
import { getServerCommand, NSENTER, SandboxError } from "./bubblewrap.ts";
import { packDatagram, unpackDatagrams } from "./datagrams.ts";
import { openNamespace } from "./namespaces.ts";
import { getForwardSocket, NETWORK_COMMAND, SERVER_SOCKET } from "./network-command.ts";
import { joinSockets, type NetworkReport, type NetworkRequest } from "./network-process.ts";
import { LOCALHOST, type Target } from "./targets.ts";

/** In milliseconds. */
const CONNECT_TIMEOUT = 10_000;
const START_TIMEOUT = 10_000;

/** In characters. What comes before the connection itself is never this long. */
const MAX_HEAD = 1000;

/** The addresses that only mean something on this computer, or in the network that it is in. */
const PRIVATE = new BlockList();
for (const [address, prefix] of [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["224.0.0.0", 3],
] as const)
  PRIVATE.addSubnet(address, prefix, "ipv4");
for (const [address, prefix] of [
  ["::", 127],
  ["64:ff9b::", 96],
  ["fc00::", 7],
  ["fe80::", 10],
  ["ff00::", 8],
] as const)
  PRIVATE.addSubnet(address, prefix, "ipv6");

interface NetworkOptions {
  /** For the sockets that the server and the process have for each other. */
  directory: string;
  /** That of a process in the sandbox. */
  processId: number;
  /** Asked again for every connection. */
  isAllowed: (target: Target) => boolean;
  /** Called for a name that leads to an address in the local network, which the user has to allow as well. */
  onPrivate: (target: Target) => void;
  onReport: (report: NetworkReport) => void;
}

export type Network = Awaited<ReturnType<typeof openNetwork>>;

/**
 * Gives a sandbox its network, with a process that is in there. What that lets through comes here, and goes on to where
 * the program wanted to connect to.
 */
export async function openNetwork(options: NetworkOptions, request: NetworkRequest) {
  const { directory, processId, isAllowed, onPrivate, onReport } = options;
  const connections = new Map<Socket, Target>();
  const server = createServer({ allowHalfOpen: true }, async (socket) => {
    socket.on("error", () => socket.destroy());
    const { target, rest } = (await readHead(socket)) ?? {};
    // The process only has what was allowed when it got to know it.
    if (!target || !rest || !isAllowed(target)) return void socket.destroy();
    connections.set(socket, target);
    socket.on("close", () => connections.delete(socket));
    try {
      const addresses = await findAddresses(target, isAllowed, onPrivate);
      if (target.protocol === "udp") return passDatagrams(socket, rest, addresses[0], target.port);
      const outgoing = await connectFirst(addresses, target.port);
      if (socket.destroyed) return void outgoing.destroy();
      if (rest.length > 0) outgoing.write(rest);
      joinSockets(socket, outgoing);
    } catch {
      // The program gets to know it from the connection, which was there for it already.
      socket.destroy();
    }
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(join(directory, SERVER_SOCKET), resolve);
  });

  const namespace = openNamespace(processId, "net");
  const child = Bun.spawn(
    [
      ...[NSENTER, ...namespace.options, "--preserve-credentials", "--keep-caps", "--"],
      ...[...getServerCommand(false), NETWORK_COMMAND, directory],
    ],
    { stdin: "pipe", stdout: "pipe", stderr: "pipe", env: { ...getSandboxEnvironment() } },
  );
  let errors = "";
  Readable.fromWeb(child.stderr as never).on("data", (text) => {
    errors = (errors + text).slice(-MAX_HEAD);
  });
  let last = "";
  const send = (next: NetworkRequest) => {
    // What is open already may not be allowed anymore, also if the process has to do nothing else than before.
    for (const [socket, target] of connections) if (!isAllowed(target)) socket.destroy();
    const line = JSON.stringify(next);
    if (line === last) return;
    last = line;
    child.stdin.write(`${line}\n`);
    child.stdin.flush();
  };
  const stop = () => {
    child.kill("SIGKILL");
    server.close();
    for (const socket of connections.keys()) socket.destroy();
  };
  const started = new Promise<void>((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new SandboxError("The network of the sandbox did not start")),
      START_TIMEOUT,
    );
    const lines = createInterface({ input: Readable.fromWeb(child.stdout as never) });
    lines.on("line", (line) => {
      onReport(JSON.parse(line));
      clearTimeout(timer);
      resolve();
    });
    child.exited.then(() => {
      clearTimeout(timer);
      reject(
        new SandboxError(`The network of the sandbox could not start: ${errors.trim().split("\n").at(-1)}`),
      );
    });
  });
  send(request);
  try {
    await started;
  } catch (error) {
    stop();
    throw error;
  } finally {
    namespace.close();
  }
  return {
    update: send,
    /** The path of the socket that leads to a port of the sandbox, if that is one of the forwards. */
    getSocketPath: (port: number) => join(directory, getForwardSocket(port)),
    exited: child.exited,
    stop,
  };
}

/** Reads what the process says about a connection, and the first part of what came after that. */
function readHead(socket: Socket) {
  return new Promise<{ target: Target; rest: Buffer } | undefined>((resolve) => {
    let head = Buffer.alloc(0);
    const finish = (result?: { target: Target; rest: Buffer }) => {
      socket.pause();
      socket.off("data", read);
      resolve(result);
    };
    const read = (part: Buffer) => {
      head = Buffer.concat([head, part]);
      const end = head.indexOf("\n");
      if (end !== -1)
        finish({ target: JSON.parse(head.toString("utf8", 0, end)), rest: head.subarray(end + 1) });
      else if (head.length > MAX_HEAD) finish();
    };
    socket.on("data", read);
    socket.once("close", () => finish());
  });
}

/**
 * Finds the addresses of a target. Whoever has a name can let it lead anywhere, also to this computer or to others in its
 * network, so the user has to allow such an address by itself.
 */
export async function findAddresses(
  { protocol, host, port }: Target,
  isAllowed: NetworkOptions["isAllowed"],
  onPrivate: NetworkOptions["onPrivate"],
) {
  if (host === LOCALHOST) return ["127.0.0.1", "::1"];
  if (isIP(host)) return [host];
  const found = (await lookup(host, { all: true })).map(({ address }) =>
    address.replace(/^::ffff:(?=\d+\.)/i, ""),
  );
  const usable = found.filter((address) => {
    if (!isPrivate(address)) return true;
    const target = { protocol, host: isLoopback(address) ? LOCALHOST : address, port };
    if (isAllowed(target)) return true;
    onPrivate(target);
    return false;
  });
  if (usable.length === 0) throw new Error(`${host} has no address that is allowed`);
  return usable;
}

function isLoopback(address: string) {
  return address === "::1" || address.startsWith("127.");
}

function isPrivate(address: string) {
  if (PRIVATE.check(address, isIPv6(address) ? "ipv6" : "ipv4")) return true;
  const own = Object.values(networkInterfaces()).flatMap((addresses) => addresses ?? []);
  return own.some((other) => other.address === address);
}

/** Connects to the first address that answers. */
async function connectFirst(addresses: readonly string[], port: number) {
  let problem: unknown;
  for (const host of addresses) {
    try {
      return await new Promise<Socket>((resolve, reject) => {
        const socket = connect({ host, port, allowHalfOpen: true });
        const fail = (error: Error) => {
          socket.destroy();
          reject(error);
        };
        const timer = setTimeout(fail, CONNECT_TIMEOUT, new Error(`${host} does not answer`));
        socket.once("error", fail);
        socket.once("connect", () => {
          clearTimeout(timer);
          socket.off("error", fail);
          resolve(socket);
        });
      });
    } catch (error) {
      problem = error;
    }
  }
  throw problem;
}

/** Sends the datagrams in a stream to an address, and puts what comes back in the stream. */
function passDatagrams(stream: Socket, rest: Buffer, address = "", port: number) {
  const socket = createSocket(isIPv6(address) ? "udp6" : "udp4");
  const send = unpackDatagrams((datagram) => socket.send(datagram, port, address));
  socket.on("error", () => stream.destroy());
  socket.on("message", (datagram, from) => {
    if (from.port === port) stream.write(packDatagram(datagram));
  });
  stream.on("close", () => socket.close());
  send(rest);
  stream.on("data", send);
  stream.on("end", () => stream.destroy());
  stream.resume();
}
