import { expect, test } from "bun:test";
import {
  approveConfig,
  EMPTY_CONFIG,
  findAsks,
  listTargets,
  parseConfig,
  restrictConfig,
  type SandboxConfig,
} from "./config.ts";

const EXAMPLE = `{
  "files": { "read": ["~/.config/gh", "../shared-assets"], "write": ["~/.cache/ms-playwright"] },
  "environment": {
    "set": { "NODE_ENV": "development" },
    "pass": ["NPM_TOKEN"], // only the name, never the value
  },
  "network": {
    "hosts": ["registry.npmjs.org", "*.github.com", "github.com:22"],
    "host_ports": ["tcp:5432"],
    "forwards": [5173],
  },
  "devices": ["/dev/kvm"],
  "limits": { "memory": "8G", "processes": 2000 },
  "setup": "bun install",
}`;

test("all that a project can declare is read, also with comments", () => {
  expect(parseConfig(EXAMPLE)).toEqual({
    read: ["~/.config/gh", "../shared-assets"],
    write: ["~/.cache/ms-playwright"],
    set: { NODE_ENV: "development" },
    pass: ["NPM_TOKEN"],
    hosts: ["registry.npmjs.org", "*.github.com", "github.com:22"],
    hostPorts: ["tcp:5432"],
    forwards: [5173],
    devices: ["/dev/kvm"],
    memory: "8G",
    processes: 2000,
    setup: "bun install",
  });
  expect(parseConfig("{}")).toEqual(EMPTY_CONFIG);
});

test("what is not known or not valid is refused, with where it is", () => {
  const cases = [
    ["{", "It is not valid JSON"],
    ["[]", "The file has to be an object"],
    ['{ "file": {} }', 'The file cannot have "file"'],
    ['{ "files": { "reads": [] } }', 'files cannot have "reads"'],
    ['{ "files": { "read": "/a" } }', "files.read has to be a list"],
    [
      '{ "files": { "read": ["src"] } }',
      'files.read has "src", which is not a path that starts with /, ~/ or ../',
    ],
    ['{ "network": { "hosts": ["https://a.b"] } }', 'network.hosts has "https://a.b", which is not a host'],
    ['{ "network": { "hosts": ["a.b:99999"] } }', 'network.hosts has "a.b:99999", which is not a host'],
    ['{ "network": { "hosts": ["localhost"] } }', 'network.hosts has "localhost", which is not a host'],
    [
      '{ "network": { "host_ports": [5432] } }',
      'network.host_ports has 5432, which is not a port like "tcp:5432"',
    ],
    ['{ "network": { "forwards": ["5173"] } }', 'network.forwards has "5173", which is not a port'],
    ['{ "devices": ["/dev/../etc"] }', 'devices has "/dev/../etc", which is not a path in /dev'],
    ['{ "limits": { "memory": 8 } }', 'limits.memory has 8, which is not a size like "8G"'],
    ['{ "limits": { "processes": 0 } }', "limits.processes has 0, which is not a number of processes"],
    [
      '{ "environment": { "set": { "A B": "" } } }',
      'environment.set has "A B", which is not the name of a variable',
    ],
    ['{ "setup": "" }', 'setup has "", which is not a command'],
  ];
  for (const [text = "", error] of cases) expect(() => parseConfig(text)).toThrow(error);
});

test("a host without a port has the usual two, and a wildcard leaves out the name itself", () => {
  const config = { ...EMPTY_CONFIG, hosts: ["a.b", "*.c.d:22", "[2001:db8::1]:80"], hostPorts: ["udp:53"] };
  expect(listTargets(config)).toEqual([
    { protocol: "tcp", host: "a.b", port: 80 },
    { protocol: "tcp", host: "a.b", port: 443 },
    { protocol: "tcp", host: "*.c.d", port: 22 },
    { protocol: "tcp", host: "2001:db8::1", port: 80 },
    { protocol: "udp", host: "localhost", port: 53 },
  ]);
});

const config = (parts: Partial<SandboxConfig>): SandboxConfig => ({ ...EMPTY_CONFIG, ...parts });

test("only what a project has not asked for before is to be approved", () => {
  const first = parseConfig(EXAMPLE);
  const asks = findAsks(first, undefined);
  expect(asks.map(({ value }) => value)).toEqual([
    "~/.config/gh",
    "../shared-assets",
    "~/.cache/ms-playwright",
    "registry.npmjs.org",
    "*.github.com",
    "github.com:22",
    "tcp:5432",
    "5173",
    "/dev/kvm",
  ]);
  const approved = approveConfig(first, undefined);
  expect(findAsks(first, approved)).toEqual([]);
  // These only have an effect in the sandbox.
  expect(findAsks({ ...first, setup: "other", set: { A: "b" }, pass: [] }, approved)).toEqual([]);
  expect(findAsks({ ...first, hosts: [], memory: "4G" }, approved)).toEqual([]);
  // To write is more than to read.
  expect(findAsks({ ...first, write: ["~/.config/gh"] }, approved)).toEqual([
    { kind: "write", value: "~/.config/gh" },
  ]);
});

test("a limit that is higher or gone is to be approved", () => {
  const approved = approveConfig(config({ memory: "8G", processes: 10 }), undefined);
  expect(findAsks(config({ memory: "8192M", processes: 9 }), approved)).toEqual([]);
  expect(findAsks(config({ memory: "9G" }), approved)).toEqual([
    { kind: "memory", value: "9G" },
    { kind: "processes", value: "" },
  ]);
  expect(restrictConfig(config({ memory: "9G" }), approved)).toMatchObject({ memory: "8G", processes: 10 });
});

test("without an approval, a project only gets what does not need one", () => {
  const { read, hosts, forwards, set, setup, memory } = restrictConfig(parseConfig(EXAMPLE), undefined);
  expect({ read, hosts, forwards }).toEqual({ read: [], hosts: [], forwards: [] });
  expect({ set, setup, memory }).toEqual({
    set: { NODE_ENV: "development" },
    setup: "bun install",
    memory: "8G",
  });
});

test("another approval adds to the ones before, as sessions can have other versions of the file", () => {
  const first = approveConfig(config({ hosts: ["a.b"] }), undefined);
  const both = approveConfig(config({ hosts: ["c.d"] }), first);
  expect(findAsks(config({ hosts: ["a.b", "c.d"] }), both)).toEqual([]);
});
