import { createSocket, type RemoteInfo, type Socket as UdpSocket } from "node:dgram";
import { readFileSync } from "node:fs";
import { connect, createServer, isIP, isIPv6, type Server, type Socket } from "node:net";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { createQueue } from "../queue.ts";
import { packDatagram, unpackDatagrams } from "./datagrams.ts";
import { answerQuery } from "./dns.ts";
import { getForwardSocket, SERVER_SOCKET } from "./network-command.ts";
import { LOCALHOST, matchesHost, type Target } from "./targets.ts";

/** What the server tells, each time that something about it changes. */
export interface NetworkRequest {
  /** Where programs can connect to. The host can be like "*.example.com". */
  allowed: readonly Target[];
  /** The ports of the sandbox that the server connects to. */
  forwards: readonly number[];
}

/** What the server gets to know, at first and each time that it changes. */
export interface NetworkReport {
  /** Where programs could not connect to. Some of it can be allowed by now. */
  refused: readonly Target[];
  /** The TCP ports on which programs in the sandbox listen. */
  listening: readonly number[];
}

/** In milliseconds. This is how long it can take until the server knows what was refused. */
const REPORT_INTERVAL = 500;
/** In milliseconds. This is how long it can take until the server knows that something listens. */
const LISTEN_INTERVAL = 2000;
/** In milliseconds. What was refused is forgotten after a while, also if nothing else happens. */
const REFRESH_INTERVAL = 60_000;
/** In milliseconds. After this long without a datagram, there will be no answer to the last one. */
const DATAGRAM_TIMEOUT = 60_000;
/** How many names can have an address. */
const MAX_NAMES = 10_000;
const MAX_NOTED = 1000;
/** How many places can be open at a time. A program can look up any number of names below one that is allowed. */
const MAX_RELAYS = 1000;

const NFT = "/usr/sbin/nft";
const IP = "/usr/sbin/ip";
const LOCAL_ADDRESSES = ["127.0.0.1", "::1"] as const;
const DNS_PORT = 53;

/**
 * Sends what is allowed on to the ports of this process. All else gets an error at once, and goes in a set, by its
 * protocol, address and port. A port of this computer is refused as nothing listens on it, so that is noted from the
 * answer. For UDP there is none.
 */
const RULES = `table inet mp_dev {
  map allowed4 { type inet_proto . ipv4_addr . inet_service : ipv4_addr . inet_service; }
  map allowed6 { type inet_proto . ipv6_addr . inet_service : ipv6_addr . inet_service; }
  set refused4 {
    type inet_proto . ipv4_addr . inet_service; size ${MAX_NOTED}; flags dynamic,timeout; timeout 10m;
  }
  set refused6 {
    type inet_proto . ipv6_addr . inet_service; size ${MAX_NOTED}; flags dynamic,timeout; timeout 10m;
  }
  set refused_local {
    type inet_proto . inet_service; size ${MAX_NOTED}; flags dynamic,timeout; timeout 10m;
  }
  chain send_allowed {
    type nat hook output priority -100;
    dnat ip to meta l4proto . ip daddr . th dport map @allowed4
    dnat ip6 to meta l4proto . ip6 daddr . th dport map @allowed6
  }
  chain refuse_others {
    type filter hook output priority 0;
    ct status dnat accept
    ip saddr 127.0.0.1 ip daddr 127.0.0.0/8 jump note_local
    ip6 saddr ::1 ip6 daddr ::1 jump note_local
    ct state established,related accept
    ip daddr 127.0.0.0/8 accept
    ip6 daddr ::1 accept
    meta l4proto { tcp, udp } update @refused4 { meta l4proto . ip daddr . th dport }
    meta l4proto { tcp, udp } update @refused6 { meta l4proto . ip6 daddr . th dport }
    meta l4proto tcp reject with tcp reset
    reject
  }
  chain note_local {
    tcp flags & (rst | ack) == rst | ack tcp sequence 0 update @refused_local { meta l4proto . tcp sport }
    udp dport != ${DNS_PORT} ct state new update @refused_local { meta l4proto . udp dport }
    accept
  }
}
`;

/**
 * Takes care of the network of a sandbox. It is in that network, but not in the sandbox, and has rights there that no
 * program in the sandbox has. The network leads nowhere: what programs send to other places comes here, and from here
 * it goes to the server, which connects to the real place. Ends when its input does.
 */
export async function runNetworkProcess([directory = ""]: readonly string[]) {
  // Otherwise the system would drop what goes to another address before the rules see it.
  await run([IP, "route", "add", "local", "0.0.0.0/0", "dev", "lo", "table", "local", "src", "127.0.0.1"]);
  // This computer may have no IPv6 at all.
  await run([IP, "-6", "route", "add", "local", "::/0", "dev", "lo", "table", "local"]).catch(() => {});
  await run([NFT, "-f", "-"], RULES);

  let allowed: readonly Target[] = [];
  const names = createNames();
  /** By the protocol, address and port. */
  const relays = new Map<string, Relay>();
  const forwards = new Map<number, Server>();
  const inTurn = createQueue();

  /** The addresses that programs connect to for a host. For one like "*.example.com" these are of all names so far. */
  const listAddresses = ({ protocol, host, port }: Target) => {
    const toPlace = (address: string, name = host) => ({ address, target: { protocol, host: name, port } });
    if (host === LOCALHOST) return LOCAL_ADDRESSES.map((address) => toPlace(address));
    if (isIP(host)) return [toPlace(host)];
    return names
      .list()
      .filter(([name]) => matchesHost(host, name))
      .map(([name, address]) => toPlace(address, name));
  };
  /** Opens a port for each place that is allowed, and closes the others. */
  const update = () =>
    inTurn(async () => {
      const wanted = new Map(
        allowed.flatMap(listAddresses).map((place) => [toElement(place.address, place.target), place]),
      );
      for (const [element, relay] of relays) {
        if (wanted.has(element)) continue;
        relays.delete(element);
        relay.close();
        await changeElement("delete", relay.address, `${element} : ${relay.own}`).catch((error) =>
          console.error(error),
        );
      }
      for (const [element, { address, target }] of wanted) {
        if (relays.has(element) || relays.size >= MAX_RELAYS) continue;
        try {
          const relay = await openRelay(target, address, join(directory, SERVER_SOCKET));
          relays.set(element, relay);
          await changeElement("add", address, `${element} : ${relay.own}`);
        } catch (error) {
          console.error(error);
        }
      }
    });

  const dns = createSocket("udp4");
  dns.on("error", (error) => console.error(error));
  dns.on("message", async (query, { port, address }) => {
    const known = names.count();
    const answer = answerQuery(query, names.find);
    // If the name is allowed already, the first connection has to work.
    if (names.count() !== known && allowed.length > 0) await update();
    if (answer) dns.send(answer, port, address);
  });
  await new Promise<void>((resolve) => dns.bind(DNS_PORT, LOCAL_ADDRESSES[0], resolve));

  const updateForwards = (ports: readonly number[]) => {
    for (const [port, server] of forwards) {
      if (ports.includes(port)) continue;
      forwards.delete(port);
      server.close();
    }
    for (const port of ports) {
      if (forwards.has(port)) continue;
      const server = createServer({ allowHalfOpen: true }, (socket) => forward(socket, port));
      server.on("error", (error) => console.error(error));
      server.listen(join(directory, getForwardSocket(port)));
      forwards.set(port, server);
    }
  };

  const input = createInterface({ input: process.stdin });
  input.on("line", (line) => {
    const request: NetworkRequest = JSON.parse(line);
    allowed = request.allowed;
    update();
    updateForwards(request.forwards);
  });
  input.on("close", () => process.exit());

  let last = "";
  let activity = "";
  let table = "";
  let tableAt = 0;
  let listening: Listening = { tcp: new Set(), udp: new Set() };
  let listeningAt = 0;
  while (true) {
    const own = new Set([...relays.values()].map((relay) => relay.port));
    // The rest takes much longer than this, and most of the time nothing has happened.
    const activityNow = readActivity();
    const now = performance.now();
    const isActive = activityNow !== activity;
    activity = activityNow;
    if (isActive || now - tableAt > REFRESH_INTERVAL) {
      table = await run([NFT, "--json", "list", "table", "inet", "mp_dev"]).catch(() => table);
      tableAt = now;
    }
    if (isActive || now - listeningAt > LISTEN_INTERVAL) {
      listening = { tcp: listListening("tcp", "0A"), udp: listListening("udp", "07") };
      listeningAt = now;
    }
    const report = table ? createReport(table, listening, names.toName, own) : undefined;
    const json = JSON.stringify(report);
    // The first one also says that all is ready.
    if (report && json !== last) await Bun.write(Bun.stdout, `${json}\n`);
    last = json ?? last;
    await Bun.sleep(REPORT_INTERVAL);
  }
}

/** Gives every name an address that nobody else has, from the range for tests of networks. */
function createNames() {
  const byName = new Map<string, string>();
  const byAddress = new Map<string, string>();
  return {
    find: (name: string) => {
      if (name === LOCALHOST || name.endsWith(`.${LOCALHOST}`)) return LOCAL_ADDRESSES[0];
      const known = byName.get(name);
      if (known !== undefined || byName.size >= MAX_NAMES) return known;
      const number = byName.size + 1;
      const address = `198.18.${number >> 8}.${number & 0xff}`;
      byName.set(name, address);
      byAddress.set(address, name);
      return address;
    },
    list: () => [...byName],
    count: () => byName.size,
    /** Returns the address itself if it has no name. */
    toName: (address: string) => byAddress.get(address) ?? address,
  };
}

/** The ports on which something listens, also those of this process. */
type Listening = Record<Target["protocol"], ReadonlySet<number>>;

interface Relay {
  /** The one that programs connect to. */
  address: string;
  port: number;
  /** That of this process, as the rules have it. */
  own: string;
  close: () => void;
}

/** Listens on a port of its own for what programs send to an address, and passes it on to the server. */
async function openRelay(target: Target, address: string, serverPath: string): Promise<Relay> {
  const own = isIPv6(address) ? LOCAL_ADDRESSES[1] : LOCAL_ADDRESSES[0];
  const connectServer = () => {
    const socket = connect({ path: serverPath, allowHalfOpen: true });
    socket.write(`${JSON.stringify(target)}\n`);
    return socket;
  };
  const { port, close } = await (target.protocol === "tcp" ? relayTcp : relayUdp)(own, connectServer);
  return { address, port, own: `${own} . ${port}`, close };
}

function relayTcp(own: string, connectServer: () => Socket) {
  return new Promise<{ port: number; close: () => void }>((resolve, reject) => {
    const server = createServer({ allowHalfOpen: true }, (socket) => joinSockets(socket, connectServer()));
    server.on("error", reject);
    server.listen(0, own, () => {
      const address = server.address();
      const port = typeof address === "object" ? (address?.port ?? 0) : 0;
      resolve({ port, close: () => void server.close() });
    });
  });
}

function relayUdp(own: string, connectServer: () => Socket) {
  return new Promise<{ port: number; close: () => void }>((resolve, reject) => {
    const socket: UdpSocket = createSocket(isIPv6(own) ? "udp6" : "udp4");
    /** The connections to the server, by the ports that the programs have. */
    const flows = new Map<string, Socket>();
    const openFlow = (key: string, { port, address }: RemoteInfo) => {
      const flow = connectServer();
      flow.on(
        "data",
        unpackDatagrams((datagram) => socket.send(datagram, port, address)),
      );
      flow.setTimeout(DATAGRAM_TIMEOUT, () => flow.destroy());
      flow.on("error", () => flow.destroy());
      flow.on("end", () => flow.destroy());
      flow.on("close", () => {
        if (flows.get(key) === flow) flows.delete(key);
      });
      flows.set(key, flow);
      return flow;
    };
    socket.on("message", (datagram, from) => {
      const key = `${from.address} ${from.port}`;
      (flows.get(key) ?? openFlow(key, from)).write(packDatagram(datagram));
    });
    socket.on("error", reject);
    socket.bind(0, own, () => {
      const close = () => {
        socket.close();
        for (const flow of flows.values()) flow.destroy();
      };
      resolve({ port: socket.address().port, close });
    });
  });
}

/** Connects something from the server to a port of the sandbox, on whichever local address there is something. */
function forward(socket: Socket, port: number, [address, ...others]: readonly string[] = LOCAL_ADDRESSES) {
  if (address === undefined) return void socket.destroy();
  // Before there is a connection, nothing else takes care of these.
  const ignore = () => {};
  socket.on("error", ignore);
  const local = connect({ host: address, port, allowHalfOpen: true });
  const tryNext = () => forward(socket, port, others);
  local.once("error", tryNext);
  local.once("connect", () => {
    local.off("error", tryNext);
    if (socket.destroyed) return void local.destroy();
    joinSockets(socket, local);
  });
}

/** Passes on what comes out of either socket to the other one, until both are done or one breaks. */
export function joinSockets(one: Socket, other: Socket) {
  for (const [from, to] of [
    [one, other],
    [other, one],
  ] as const) {
    from.on("error", () => to.destroy());
    from.on("close", (hadError) => {
      if (hadError || !from.readableEnded) to.destroy();
    });
    from.pipe(to);
  }
}

/** Counts the packets in the network, among other things. */
function readActivity() {
  return ["snmp", "snmp6"].map((name) => readProc(name).join("\n")).join("\n");
}

/** Returns no lines if there is no such file. */
function readProc(name: string) {
  try {
    return readFileSync(`/proc/self/net/${name}`, "utf8").split("\n");
  } catch {
    return [];
  }
}

/** Finds what is in the sets of the rules, as nft lists those. */
function createReport(
  list: string,
  listening: Listening,
  toName: (address: string) => string,
  own: ReadonlySet<number>,
): NetworkReport {
  const {
    nftables,
  }: { nftables: { set?: { name: string; elem?: { elem: { val: { concat: unknown[] } } }[] } }[] } =
    JSON.parse(list);
  const readSet = (name: string) => {
    const set = nftables.find((entry) => entry.set?.name === name)?.set;
    return (set?.elem ?? []).map(({ elem }) => elem.val.concat);
  };
  const others = ["refused4", "refused6"].flatMap(readSet).map(([protocol, address, port]) => ({
    protocol: protocol as Target["protocol"],
    host: toName(String(address)),
    port: Number(port),
  }));
  const local = readSet("refused_local").map(([protocol, port]) => ({
    protocol: protocol as Target["protocol"],
    host: LOCALHOST,
    port: Number(port),
  }));
  return {
    // Something can have started to listen since then. For UDP, this can also have worked.
    refused: [...others, ...local.filter(({ protocol, port }) => !listening[protocol].has(port))].sort(
      compareTargets,
    ),
    listening: [...listening.tcp].filter((port) => !own.has(port)).sort((a, b) => a - b),
  };
}

/** The set has no order, and another one is not another report. */
function compareTargets(a: Target, b: Target) {
  return a.host.localeCompare(b.host) || a.port - b.port || a.protocol.localeCompare(b.protocol);
}

/** The ports on which something in the network listens, by the code that the system has for that state. */
function listListening(protocol: Target["protocol"], state: string) {
  const lines = [protocol, `${protocol}6`].flatMap((name) => readProc(name).slice(1));
  const ports = lines.flatMap((line) => {
    const [, port, found] = /^\s*\d+: \w+:(\w{4}) \w+:\w{4} (\w\w) /.exec(line) ?? [];
    return port !== undefined && found === state ? [Number.parseInt(port, 16)] : [];
  });
  return new Set(ports);
}

function toElement(address: string, { protocol, port }: Target) {
  return `${protocol} . ${address} . ${port}`;
}

async function changeElement(change: "add" | "delete", address: string, element: string) {
  const version = isIPv6(address) ? 6 : 4;
  await run([NFT, "-f", "-"], `${change} element inet mp_dev allowed${version} { ${element} }\n`);
}

async function run(command: string[], input = "") {
  const child = Bun.spawn(command, { stdin: Buffer.from(input), stdout: "pipe", stderr: "pipe" });
  const [output, error] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
  ]);
  if (await child.exited) throw new Error(`${command[0]} failed: ${error.trim()}`);
  return output;
}
