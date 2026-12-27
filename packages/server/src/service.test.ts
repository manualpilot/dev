import { afterEach, beforeEach, expect, test } from "bun:test";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { createUnit, runService } from "./service.ts";
import { createTemporaryDirectory } from "./test-repository.ts";

const executable = "/opt/mp-develop";

let root: string;
let unit: string;

beforeEach(() => {
  root = createTemporaryDirectory();
  unit = join(root, "systemd/user/mp-develop.service");
});

afterEach(() => {
  rmSync(root, { recursive: true });
});

/** Makes a program that only keeps what it is asked, and fails for one of the commands. Returns its path. */
function fakeSystemctl({
  paths = `${root}/user.control ${root}/systemd/user /etc/systemd/user`,
  fails = "",
} = {}) {
  const path = join(root, "systemctl");
  const script = `#!/bin/sh
[ "$2" = show ] && echo "${paths}" && exit
echo "$@" >> "${root}/calls"
[ "$2" != "${fails}" ] || exit 5
`;
  writeFileSync(path, script, { mode: 0o755 });
  return path;
}

/** Makes a program that has this to say about whether the user lingers. Returns its path. */
function fakeLoginctl(answer = "echo yes") {
  const path = join(root, "loginctl");
  writeFileSync(path, `#!/bin/sh\n${answer}\n`, { mode: 0o755 });
  return path;
}

function readCalls() {
  const path = join(root, "calls");
  return existsSync(path) ? readFileSync(path, "utf8").trim().split("\n") : [];
}

test("the service keeps the variables that are for the server", () => {
  const lines = createUnit("/opt/mp-develop", {
    PATH: "/opt/bin:/usr/bin",
    PORT: "8080",
    ORIGIN: "",
    DATABASE_PATH: "data/a.sqlite",
    HOME: "/home/a",
  }).split("\n");
  expect(lines).toContain('ExecStart="/opt/mp-develop"');
  expect(lines.filter((line) => line.startsWith("Environment="))).toEqual([
    'Environment="PATH=/opt/bin:/usr/bin"',
    'Environment="PORT=8080"',
    `Environment="DATABASE_PATH=${resolve("data/a.sqlite")}"`,
  ]);
});

test("what has a meaning in a unit is escaped", () => {
  const lines = createUnit('/opt/a "b" %h/mp-develop', { SHELL: "/a\\b\nc" }).split("\n");
  expect(lines).toContain('ExecStart="/opt/a \\"b\\" %%h/mp-develop"');
  expect(lines).toContain('Environment="SHELL=/a\\\\b\\nc"');
});

test("installing also starts the service, and uninstalling also stops it", () => {
  const systemctl = fakeSystemctl();
  expect(runService("install", { systemctl, loginctl: fakeLoginctl(), executable })).toBe(0);
  expect(readFileSync(unit, "utf8")).toBe(createUnit(executable, process.env));
  const installed = [
    "--user daemon-reload",
    "--user enable mp-develop.service",
    "--user restart mp-develop.service",
  ];
  expect(readCalls()).toEqual(installed);

  expect(runService("uninstall", { systemctl, loginctl: fakeLoginctl() })).toBe(0);
  expect(existsSync(unit)).toBe(false);
  expect(readCalls().slice(installed.length)).toEqual([
    "--user disable --now mp-develop.service",
    "--user daemon-reload",
  ]);
  expect(runService("uninstall", { systemctl, loginctl: fakeLoginctl() })).toBe(1);
});

test("a service that does not start is an error", () => {
  const systemctl = fakeSystemctl({ fails: "restart" });
  expect(runService("install", { systemctl, loginctl: fakeLoginctl(), executable })).toBe(5);
});

test("a service that does not stop stays installed", () => {
  const systemctl = fakeSystemctl({ fails: "disable" });
  runService("install", { systemctl, loginctl: fakeLoginctl(), executable });
  expect(runService("uninstall", { systemctl, loginctl: fakeLoginctl() })).toBe(5);
  expect(existsSync(unit)).toBe(true);
});

test("without systemd for the user, nothing is installed", () => {
  const systemctl = fakeSystemctl({ paths: "" });
  const loginctl = fakeLoginctl();
  expect(runService("install", { systemctl, loginctl, executable })).toBe(1);
  expect(runService("uninstall", { systemctl, loginctl })).toBe(1);
  expect(runService("install", { systemctl: null, loginctl, executable })).toBe(1);
  expect(readCalls()).toEqual([]);
});

test.each(["echo no", "exit 1"])("without lingering, nothing is installed (%s)", (answer) => {
  const systemctl = fakeSystemctl();
  expect(runService("install", { systemctl, loginctl: fakeLoginctl(answer), executable })).toBe(1);
  expect(existsSync(unit)).toBe(false);
  expect(readCalls()).toEqual([]);
});

test.each([
  ["start", "--user start mp-develop.service"],
  ["stop", "--user stop mp-develop.service"],
  ["restart", "--user restart mp-develop.service"],
  ["status", "--user status --no-pager mp-develop.service"],
])("%s is up to systemd", (action, call) => {
  const systemctl = fakeSystemctl({ fails: action });
  expect(runService(action, { systemctl, loginctl: fakeLoginctl() })).toBe(5);
  expect(readCalls()).toEqual([call]);
});

test.each([undefined, "reload"])("%p is not something to do with a service", (action) => {
  expect(runService(action, { systemctl: fakeSystemctl(), loginctl: fakeLoginctl() })).toBe(1);
  expect(readCalls()).toEqual([]);
});

test("only the built executable can be installed", () => {
  expect(runService("install", { systemctl: fakeSystemctl(), loginctl: fakeLoginctl() })).toBe(1);
  expect(existsSync(unit)).toBe(false);
});
