import { isIP } from "node:net";
import { isHostName, LOCALHOST, type Target } from "./targets.ts";

/** Where a project says what it needs, from the root of its repository. */
export const CONFIG_PATH = ".mp-dev/sandbox.json";

/** What a project declares in its sandbox.json. What is not there is empty. */
export interface SandboxConfig {
  /** The paths outside of the repository that it needs, as they are in the file. */
  read: readonly string[];
  write: readonly string[];
  /** The variables that it sets. */
  set: Readonly<Record<string, string>>;
  /** The names of the variables that the user has to add. */
  pass: readonly string[];
  /** Such as "example.com", "*.example.com" or "example.com:22". */
  hosts: readonly string[];
  /** Such as "tcp:5432". */
  hostPorts: readonly string[];
  forwards: readonly number[];
  devices: readonly string[];
  /** As systemd has it, such as "8G". */
  memory?: string;
  processes?: number;
  /** A command that runs once for each clone. */
  setup?: string;
}

/** Something that a project cannot have until the user approves it. */
export interface Ask {
  kind: AskKind;
  /** As it is in the file. For a limit that is gone, this is "". */
  value: string;
}

export type AskKind = (typeof GRANTS)[number] | (typeof LIMITS)[number];

/** What the user has approved, by what it is for. A limit is the highest one, and is missing if there does not have to be one. */
export type Approved = Partial<Record<AskKind, readonly string[]>>;

const GRANTS = ["read", "write", "hosts", "hostPorts", "forwards", "devices"] as const;
const LIMITS = ["memory", "processes"] as const;

/** The ports of a host that comes without one. */
const DEFAULT_PORTS = [80, 443];
const MAX_PORT = 0xffff;
const UNITS = { K: 2 ** 10, M: 2 ** 20, G: 2 ** 30, T: 2 ** 40 };

export const EMPTY_CONFIG: SandboxConfig = {
  read: [],
  write: [],
  set: {},
  pass: [],
  hosts: [],
  hostPorts: [],
  forwards: [],
  devices: [],
};

/** What is wrong with a sandbox.json, or with what it asks for, in words that are for the user. */
export class ConfigError extends Error {}

/** Reads the text of a sandbox.json. Throws a ConfigError if there is anything in it that is not known. */
export function parseConfig(text: string): SandboxConfig {
  let content: unknown;
  try {
    content = Bun.JSONC.parse(text);
  } catch {
    throw new ConfigError("It is not valid JSON");
  }
  const { files, environment, network, devices, limits, setup } = toObject(content, "The file", [
    "files",
    "environment",
    "network",
    "devices",
    "limits",
    "setup",
  ]);
  const { read, write } = toObject(files, "files", ["read", "write"]);
  const { set, pass } = toObject(environment, "environment", ["set", "pass"]);
  const { hosts, host_ports, forwards } = toObject(network, "network", ["hosts", "host_ports", "forwards"]);
  const { memory, processes } = toObject(limits, "limits", ["memory", "processes"]);

  const variables = toObject(set, "environment.set");
  for (const [name, value] of Object.entries(variables)) {
    if (!isVariableName(name)) fail("environment.set", name, "the name of a variable");
    if (typeof value !== "string") fail(`environment.set.${name}`, value, "a text");
  }
  if (memory !== undefined && !(typeof memory === "string" && toBytes(memory)))
    fail("limits.memory", memory, 'a size like "8G"');
  if (processes !== undefined && !(Number.isSafeInteger(processes) && Number(processes) > 0))
    fail("limits.processes", processes, "a number of processes");
  if (setup !== undefined && !(typeof setup === "string" && setup.trim() && !setup.includes("\0")))
    fail("setup", setup, "a command");
  return {
    read: toList(read, "files.read", isPath, "a path that starts with /, ~/ or ../"),
    write: toList(write, "files.write", isPath, "a path that starts with /, ~/ or ../"),
    set: variables as Record<string, string>,
    pass: toList(pass, "environment.pass", isVariableName, "the name of a variable"),
    hosts: toList(hosts, "network.hosts", (host) => parseHost(host) !== undefined, "a host"),
    hostPorts: toList(
      host_ports,
      "network.host_ports",
      (port) => parseHostPort(port) !== undefined,
      'a port like "tcp:5432"',
    ),
    forwards: toItems(forwards, "network.forwards").map((port) =>
      isPort(port) ? port : fail("network.forwards", port, "a port"),
    ),
    devices: toList(devices, "devices", (path) => /^\/dev\/(?!.*\.\.)[^\0]+$/.test(path), "a path in /dev"),
    ...(memory !== undefined && { memory: memory as string }),
    ...(processes !== undefined && { processes: processes as number }),
    ...(setup !== undefined && { setup: setup as string }),
  };
}

/** Finds what the user still has to approve. Before the first time, a limit is less than there would be without one. */
export function findAsks(config: SandboxConfig, approved: Approved | undefined): Ask[] {
  const grants = GRANTS.flatMap((kind) =>
    config[kind]
      .map(String)
      .filter((value) => !approved?.[kind]?.includes(value))
      .map((value) => ({ kind, value })),
  );
  const limits = LIMITS.flatMap((kind) => {
    const highest = approved?.[kind]?.[0];
    if (highest === undefined || toAmount(config[kind]) <= toAmount(highest)) return [];
    return [{ kind, value: String(config[kind] ?? "") }];
  });
  return [...grants, ...limits];
}

/** Leaves out what the user has not approved. */
export function restrictConfig(config: SandboxConfig, approved: Approved | undefined): SandboxConfig {
  const asks = findAsks(config, approved);
  const isApproved = (kind: AskKind) => (value: string | number) =>
    !asks.some((ask) => ask.kind === kind && ask.value === String(value));
  const limit = (kind: (typeof LIMITS)[number]) =>
    asks.some((ask) => ask.kind === kind) ? approved?.[kind]?.[0] : config[kind];
  const [memory, processes] = [limit("memory"), limit("processes")];
  return {
    ...config,
    read: config.read.filter(isApproved("read")),
    write: config.write.filter(isApproved("write")),
    hosts: config.hosts.filter(isApproved("hosts")),
    hostPorts: config.hostPorts.filter(isApproved("hostPorts")),
    forwards: config.forwards.filter(isApproved("forwards")),
    devices: config.devices.filter(isApproved("devices")),
    memory: memory === undefined ? undefined : String(memory),
    processes: processes === undefined ? undefined : Number(processes),
  };
}

/**
 * Approves all that a project asks for. What was approved before stays, as sessions can have different versions of the
 * file. The limits are the new ones.
 */
export function approveConfig(config: SandboxConfig, approved: Approved | undefined): Approved {
  const grants = GRANTS.map((kind) => [
    kind,
    [...new Set([...(approved?.[kind] ?? []), ...config[kind].map(String)])],
  ]);
  const limits = LIMITS.flatMap((kind) =>
    config[kind] === undefined ? [] : [[kind, [String(config[kind])]]],
  );
  return Object.fromEntries([...grants, ...limits]);
}

/** The places that a project needs to connect to. */
export function listTargets({ hosts, hostPorts }: SandboxConfig): Target[] {
  return [
    ...hosts.flatMap((host) => parseHost(host) ?? []),
    ...hostPorts.flatMap((port) => parseHostPort(port) ?? []),
  ];
}

export function isVariableName(name: string) {
  return /^[a-z_][a-z0-9_]*$/i.test(name);
}

function parseHost(text: string): Target[] | undefined {
  const [, wildcard = "", name = "", port] =
    /^(\*\.)?([^:[\]]+|\[[^[\]]+\])(?::(\d{1,5}))?$/.exec(text.toLowerCase()) ?? [];
  const host = name.replace(/^\[(.*)\]$/, "$1");
  const isAddress = isIP(host) !== 0;
  if (!isAddress && !isHostName(host)) return;
  // For this computer there are the host ports.
  if ((isAddress && wildcard) || host === LOCALHOST) return;
  if (port !== undefined && !isPort(Number(port))) return;
  const ports = port === undefined ? DEFAULT_PORTS : [Number(port)];
  return ports.map((port) => ({ protocol: "tcp", host: wildcard + host, port }));
}

function parseHostPort(text: string): Target | undefined {
  const [, protocol, port] = /^(tcp|udp):(\d{1,5})$/.exec(text) ?? [];
  if (!protocol || !isPort(Number(port))) return;
  return { protocol: protocol as Target["protocol"], host: LOCALHOST, port: Number(port) };
}

function isPort(port: unknown): port is number {
  return typeof port === "number" && Number.isInteger(port) && port > 0 && port <= MAX_PORT;
}

function isPath(path: string) {
  return /^(?:\/|~\/|\.\.\/)[^\0]+$/.test(path);
}

function toBytes(size: string) {
  const [, amount, unit] = /^(\d{1,9})([KMGT])$/.exec(size) ?? [];
  return Number(amount ?? 0) * UNITS[(unit ?? "K") as keyof typeof UNITS];
}

/** Without a limit, this is infinite. */
function toAmount(limit: string | number | undefined) {
  if (limit === undefined) return Number.POSITIVE_INFINITY;
  return Number.isNaN(Number(limit)) ? toBytes(String(limit)) : Number(limit);
}

/** Without the known names, any will do. */
function toObject(value: unknown, place: string, known?: readonly string[]): Record<string, unknown> {
  if (value === undefined) return {};
  if (typeof value !== "object" || value === null || Array.isArray(value))
    throw new ConfigError(`${place} has to be an object`);
  const unknown = Object.keys(value).find((name) => known && !known.includes(name));
  if (unknown !== undefined) throw new ConfigError(`${place} cannot have "${unknown}"`);
  return value as Record<string, unknown>;
}

function toItems(value: unknown, place: string): unknown[] {
  if (value === undefined) return [];
  if (!Array.isArray(value)) throw new ConfigError(`${place} has to be a list`);
  return [...new Set(value)];
}

function toList(value: unknown, place: string, isValid: (item: string) => boolean, expected: string) {
  return toItems(value, place).map((item) =>
    typeof item === "string" && isValid(item) ? item : fail(place, item, expected),
  );
}

function fail(place: string, value: unknown, expected: string): never {
  throw new ConfigError(`${place} has ${JSON.stringify(value)}, which is not ${expected}`);
}
